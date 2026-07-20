export const SUMMARY_PATCHER_VERSION = '0.1.0';

function extractSummaryParts(text) {
    const raw = String(text || '');
    const sceneMatch = raw.match(/<scene>([\s\S]*?)<\/scene>/i);
    const detailsMatch = raw.match(/<details>\s*<summary>摘要<\/summary>([\s\S]*?)<\/details>/i);

    if (!sceneMatch || !detailsMatch) {
        return null;
    }

    const scene = sceneMatch[1].trim();
    const details = detailsMatch[1].replace(/<\/summary>/gi, '').trim();

    if (!scene || !details) {
        return null;
    }

    return { scene, details };
}

export function hasSummaryTags(text) {
    return Boolean(extractSummaryParts(text));
}

export function shouldSkipMessage(message) {
    if (!message || message.is_user || message.is_system) {
        return true;
    }

    const mes = String(message.mes || '').trim();
    if (!mes) {
        return true;
    }

    const extra = message.extra || {};
    const hasModelInfo = Boolean(extra.api || extra.model);
    if (!hasModelInfo) {
        return true;
    }

    if (mes.startsWith('【重要历史情节】')) {
        return true;
    }

    return false;
}

export function findMissingSummaryMessages(chat) {
    if (!Array.isArray(chat)) {
        return [];
    }

    return chat
        .map((message, id) => ({ message, id }))
        .filter(({ message }) => !shouldSkipMessage(message))
        .filter(({ message }) => !hasSummaryTags(message.mes))
        .map(({ message, id }) => ({
            id,
            name: message.name || '',
            date: message.send_date || '',
            chars: String(message.mes || '').length,
            hasStatus: /<status>[\s\S]*?<\/status>/.test(String(message.mes || '')),
            preview: String(message.mes || '').replace(/\s+/g, ' ').slice(0, 160),
        }));
}

export function normalizeSummaryBlock(rawText) {
    const parts = extractSummaryParts(rawText);
    if (!parts) {
        return '';
    }

    return `<scene>${parts.scene}</scene>\n<details><summary>摘要</summary>\n${parts.details}\n</details>`;
}

export function insertSummaryBlock(originalText, summaryBlock) {
    const original = String(originalText || '').trimEnd();
    const block = normalizeSummaryBlock(summaryBlock);

    if (!block || hasSummaryTags(original)) {
        return originalText;
    }

    const statusMatch = original.match(/\n*<status>[\s\S]*?<\/status>\s*$/);
    if (statusMatch) {
        const beforeStatus = original.slice(0, statusMatch.index).trimEnd();
        const status = statusMatch[0].trim();
        return `${beforeStatus}\n${block}\n${status}`;
    }

    return `${original}\n${block}`;
}
