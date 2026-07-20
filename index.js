import {
    chat,
    extractMessageFromData,
    generateRawData,
    saveChatConditional,
    saveSettingsDebounced,
    updateMessageBlock,
} from '../../../../script.js';
import {
    findMissingSummaryMessages,
    insertSummaryBlock,
    normalizeSummaryBlock,
    SUMMARY_PATCHER_VERSION,
} from './core.js';
import { callGenericPopup, POPUP_TYPE } from '../../../popup.js';
import { extension_settings } from '../../../extensions.js';

const MODULE_NAME = 'ST-Summary-Patcher';
const SETTINGS_KEY = 'summary_patcher';
const MENU_BUTTON_ID = 'summary_patcher_scan_button';
const DEFAULT_RESPONSE_LENGTH = 1600;

const DEFAULT_PROMPT_TEMPLATE = `根据正文生成用于长期记忆的剧情摘要，只输出以下格式：

<scene>具体地点 - 具体时间</scene>
<details><summary>摘要</summary>
摘要正文
</details>

摘要要求：
- 不是流水账，而是“以后继续剧情时必须记住的信息”。
- 优先保留：人物关系变化、关键回忆、情感暗示、承诺/约定、身份信息、未来会影响剧情的事件。
- 如果正文包含多个时间段，必须同时覆盖前段的情绪/回忆和后段的当前行动，不能只总结结尾。
- 弱化低价值细节，除非它们推动关系或剧情。
- 摘要控制在150字左右，优先压缩重复解释和动作细节。
- 摘要信息密度高，不评价、不升华。
- 使用第三人称叙述，玩家角色名称与正文保持一致，不使用“我”“主角”等泛称。
- 只输出上述标签，不输出额外说明。

正文：
{{source}}`;

let currentMissing = [];
let selectedMessageId = null;
let generatedBlock = '';
let popupContent = null;
let isBusy = false;

function getSettings() {
    if (!extension_settings[SETTINGS_KEY]) {
        extension_settings[SETTINGS_KEY] = {};
    }

    if (!extension_settings[SETTINGS_KEY].promptTemplate) {
        extension_settings[SETTINGS_KEY].promptTemplate = DEFAULT_PROMPT_TEMPLATE;
    }
    if (!Number.isFinite(Number(extension_settings[SETTINGS_KEY].responseLength))) {
        extension_settings[SETTINGS_KEY].responseLength = DEFAULT_RESPONSE_LENGTH;
    }

    return extension_settings[SETTINGS_KEY];
}

function saveSettings() {
    saveSettingsDebounced();
}

function getResponseLengthSetting() {
    return clampResponseLength(getSettings().responseLength);
}

function clampResponseLength(value) {
    const responseLength = Number(value);
    if (!Number.isFinite(responseLength)) {
        return DEFAULT_RESPONSE_LENGTH;
    }

    return Math.min(4000, Math.max(400, Math.round(responseLength)));
}

function escapeHtml(value) {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#039;');
}

function notifyInfo(message) {
    if (typeof toastr !== 'undefined') {
        toastr.info(message, MODULE_NAME);
    } else {
        console.info(`[${MODULE_NAME}] ${message}`);
    }
}

function notifySuccess(message) {
    if (typeof toastr !== 'undefined') {
        toastr.success(message, MODULE_NAME);
    } else {
        console.info(`[${MODULE_NAME}] ${message}`);
    }
}

function notifyError(message) {
    if (typeof toastr !== 'undefined') {
        toastr.error(message, MODULE_NAME);
    } else {
        console.error(`[${MODULE_NAME}] ${message}`);
    }
}

function setBusyState(isActive, statusText = '') {
    isBusy = isActive;

    if (!popupContent) {
        return;
    }

    popupContent.find('.summary_patcher_generate, #summary_patcher_regenerate, #summary_patcher_apply')
        .prop('disabled', isActive)
        .toggleClass('disabled', isActive);

    if (statusText) {
        popupContent.find('#summary_patcher_selected_info').text(statusText);
    }
}

function buildPopupContent() {
    const content = $(`
        <div class="summary_patcher_dialog">
            <div class="summary_patcher_header">
                <h3>摘要补全</h3>
                <div class="summary_patcher_hint">
                    扫描当前聊天中缺少 &lt;scene&gt; 和 &lt;details&gt; 摘要块的模型回复。开场白、系统消息和【重要历史情节】会被跳过。
                </div>
            </div>
            <div id="summary_patcher_summary" class="summary_patcher_summary"></div>
            <div id="summary_patcher_results" class="summary_patcher_results"></div>
            <div id="summary_patcher_generation" class="summary_patcher_generation">
                <div>
                    <b>生成结果预览</b>
                    <div id="summary_patcher_selected_info" class="summary_patcher_meta">选择一条消息生成摘要后，会在这里预览。</div>
                </div>
                <textarea id="summary_patcher_generated_text" class="text_pole summary_patcher_textarea" placeholder="生成的 <scene> 和 <details> 会出现在这里，也可以手动修改后再确认写入。"></textarea>
                <div class="summary_patcher_actions">
                    <button id="summary_patcher_regenerate" class="menu_button">重新生成</button>
                    <button id="summary_patcher_apply" class="menu_button summary_patcher_primary_button">确认写入</button>
                </div>
            </div>
        </div>
    `);

    content.on('click', '.summary_patcher_generate', async function () {
        const messageId = Number($(this).data('messageId'));
        await generateSummaryForMessage(messageId);
    });
    content.on('click', '#summary_patcher_regenerate', async function () {
        if (selectedMessageId !== null) {
            await generateSummaryForMessage(selectedMessageId);
        }
    });
    content.on('click', '#summary_patcher_apply', async () => applyGeneratedSummary());

    return content;
}

function renderSettingsHtml() {
    const settings = getSettings();
    return `
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>摘要补全</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content summary_patcher_settings">
                <label for="summary_patcher_prompt_template">摘要生成提示词模板</label>
                <textarea id="summary_patcher_prompt_template" class="text_pole summary_patcher_prompt_template" rows="12">${escapeHtml(settings.promptTemplate)}</textarea>
                <div class="summary_patcher_hint">
                    使用 <code>{{source}}</code> 表示待补摘要的单条模型正文。请让模型只输出 &lt;scene&gt; 和 &lt;details&gt; 摘要块。
                </div>
                <label for="summary_patcher_response_length">生成最大长度</label>
                <input id="summary_patcher_response_length" class="text_pole" type="number" min="400" max="4000" step="100" value="${getResponseLengthSetting()}">
                <div class="summary_patcher_hint">
                    摘要被截断、缺少 <code>&lt;/details&gt;</code> 时请调高。默认 ${DEFAULT_RESPONSE_LENGTH}。
                </div>
                <div class="summary_patcher_settings_actions">
                    <button id="summary_patcher_reset_prompt" class="menu_button">恢复默认提示词</button>
                </div>
            </div>
        </div>
    `;
}

function bindSettingsEvents() {
    $(document).on('input', '#summary_patcher_prompt_template', function () {
        getSettings().promptTemplate = String($(this).val() || '');
        saveSettings();
    });

    $(document).on('input', '#summary_patcher_response_length', function () {
        getSettings().responseLength = clampResponseLength($(this).val());
        saveSettings();
    });

    $(document).on('click', '#summary_patcher_reset_prompt', function () {
        getSettings().promptTemplate = DEFAULT_PROMPT_TEMPLATE;
        $('#summary_patcher_prompt_template').val(DEFAULT_PROMPT_TEMPLATE);
        saveSettings();
        notifySuccess('已恢复默认摘要提示词。');
    });
}

function renderScanResults() {
    if (!popupContent) {
        return;
    }

    const results = popupContent.find('#summary_patcher_results');
    const summary = popupContent.find('#summary_patcher_summary');
    const generation = popupContent.find('#summary_patcher_generation');

    generation.removeClass('summary_patcher_open');
    selectedMessageId = null;
    generatedBlock = '';

    summary.html(`<b>发现 ${currentMissing.length} 条</b>可能缺失摘要的模型回复。`);

    if (!currentMissing.length) {
        results.html('<div class="summary_patcher_empty">当前聊天没有发现需要补摘要的模型回复。</div>');
        return;
    }

    results.html(currentMissing.map(item => `
        <div class="summary_patcher_row" data-message-id="${item.id}">
            <div class="summary_patcher_row_header">
                <div>
                    <b>消息 #${item.id}</b>
                    <div class="summary_patcher_meta">${item.chars} 字 · ${item.hasStatus ? '已有 status' : '无 status'}</div>
                </div>
                <button class="menu_button summary_patcher_generate" data-message-id="${item.id}">生成摘要</button>
            </div>
            <div class="summary_patcher_meta">
                ${escapeHtml(item.name || 'unknown')} · ${escapeHtml(item.date || 'no date')}
            </div>
            <div class="summary_patcher_preview">${escapeHtml(item.preview)}</div>
        </div>
    `).join(''));
}

function scanCurrentChat() {
    currentMissing = findMissingSummaryMessages(chat);
    popupContent = buildPopupContent();
    renderScanResults();
    callGenericPopup(popupContent, POPUP_TYPE.TEXT, '', {
        wide: true,
        allowVerticalScrolling: true,
        okButton: '关闭',
    }).finally(() => {
        popupContent = null;
        selectedMessageId = null;
        generatedBlock = '';
    });
}

function buildSummaryPrompt(message) {
    const source = String(message?.mes || '').trim();
    const template = getSettings().promptTemplate || DEFAULT_PROMPT_TEMPLATE;

    if (template.includes('{{source}}')) {
        return template.replaceAll('{{source}}', source);
    }

    return `${template.trim()}\n\n正文：\n${source}`;
}

async function generateSummaryForMessage(messageId) {
    const message = chat[messageId];
    if (!message) {
        notifyError(`找不到消息 #${messageId}`);
        return;
    }
    if (isBusy) {
        notifyInfo('当前正在处理上一条摘要，请稍候。');
        return;
    }

    selectedMessageId = messageId;
    generatedBlock = '';
    popupContent?.find('#summary_patcher_generation').addClass('summary_patcher_open');
    setBusyState(true, `正在为消息 #${messageId} 生成摘要...`);
    popupContent?.find('#summary_patcher_generated_text').val('');

    try {
        const prompt = buildSummaryPrompt(message);
        console.log(`[${MODULE_NAME}] Generating summary for message #${messageId}`);
        const data = await generateRawData({
            prompt: [{ role: 'user', content: prompt }],
            responseLength: getResponseLengthSetting(),
        });
        const raw = extractMessageFromData(data);
        console.log(`[${MODULE_NAME}] Raw summary result for message #${messageId}:`, raw);
        const normalized = normalizeSummaryBlock(raw);
        if (!normalized) {
            popupContent?.find('#summary_patcher_generated_text').val(raw || '');
            popupContent?.find('#summary_patcher_selected_info').text(`消息 #${messageId} 的生成结果格式无效，可手动修改后再确认。`);
            notifyError('生成结果没有完整的 scene/details 标签，可能被截断；请调高生成最大长度后重新生成。');
            return;
        }

        generatedBlock = normalized;
        popupContent?.find('#summary_patcher_generated_text').val(normalized);
        popupContent?.find('#summary_patcher_selected_info').text(`消息 #${messageId} 的摘要已生成，请预览后确认写入。`);
    } catch (error) {
        console.error(`[${MODULE_NAME}] generation failed`, error);
        notifyError(`生成摘要失败：${error.message || error}`);
    } finally {
        setBusyState(false);
    }
}

async function saveCurrentChatAfterPatch() {
    const manualSaveButton = $('#manual_save_button');
    if (manualSaveButton.length) {
        manualSaveButton.trigger('click');
        return;
    }

    await saveChatConditional();
}

function syncCurrentSwipe(message, newText) {
    if (!Array.isArray(message.swipes)) {
        return;
    }

    const swipeId = Number.isInteger(message.swipe_id) ? message.swipe_id : 0;
    if (typeof message.swipes[swipeId] === 'string') {
        message.swipes[swipeId] = newText;
    }
}

async function applyGeneratedSummary() {
    if (isBusy) {
        notifyInfo('当前正在处理上一条摘要，请稍候。');
        return;
    }
    if (selectedMessageId === null) {
        notifyError('请先选择一条消息并生成摘要。');
        return;
    }

    const message = chat[selectedMessageId];
    if (!message) {
        notifyError(`找不到消息 #${selectedMessageId}`);
        return;
    }

    const editedBlock = normalizeSummaryBlock(popupContent?.find('#summary_patcher_generated_text').val());
    if (!editedBlock) {
        notifyError('预览内容格式无效，必须包含 scene 和 details 摘要块。');
        return;
    }

    const oldText = message['mes'];
    const newText = insertSummaryBlock(oldText, editedBlock);
    if (newText === oldText) {
        notifyInfo('这条消息已经包含摘要，未写入。');
        return;
    }

    message['mes'] = newText;
    message.extra = message.extra || {};
    message.extra.summary_patcher = {
        version: SUMMARY_PATCHER_VERSION,
        patched_at: new Date().toISOString(),
    };
    syncCurrentSwipe(message, newText);

    try {
        setBusyState(true, `正在写入消息 #${selectedMessageId}...`);
        updateMessageBlock(selectedMessageId, message);
        await saveCurrentChatAfterPatch();
        notifySuccess(`已写入消息 #${selectedMessageId} 并触发保存。`);
        currentMissing = findMissingSummaryMessages(chat);
        renderScanResults();
    } catch (error) {
        console.error(`[${MODULE_NAME}] save failed`, error);
        notifyError(`写入后保存失败：${error.message || error}`);
    } finally {
        setBusyState(false);
    }
}

function addMenuButton() {
    if ($(`#${MENU_BUTTON_ID}`).length) {
        return;
    }

    let menu = $('#extensionsMenu');
    if (!menu.length) {
        menu = $('#options');
    }
    if (!menu.length) {
        console.warn(`[${MODULE_NAME}] extensions menu not found`);
        return;
    }

    const button = $(`
        <div id="${MENU_BUTTON_ID}" class="list-group-item flex-container flexGap5 interactable" title="扫描当前聊天中缺失的摘要块">
            <div class="fa-solid fa-magnifying-glass extensionsMenuExtensionButton"></div>
            <span>聊天摘要检查</span>
        </div>
    `);

    button.on('click', scanCurrentChat);
    menu.append(button);
}

function waitForMenuAndInit() {
    const timer = setInterval(() => {
        if ($('#extensionsMenu').length || $('#options').length) {
            addMenuButton();
            if (!$('#summary_patcher_settings_container').length && $('#extensions_settings').length) {
                $('#extensions_settings').append(`<div id="summary_patcher_settings_container">${renderSettingsHtml()}</div>`);
                bindSettingsEvents();
            }
            clearInterval(timer);
            console.log(`[${MODULE_NAME}] loaded`);
        }
    }, 500);
}

$(document).ready(waitForMenuAndInit);
