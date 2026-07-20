import assert from 'node:assert/strict';
import {
    findMissingSummaryMessages,
    hasSummaryTags,
    insertSummaryBlock,
    normalizeSummaryBlock,
} from './core.js';

const completeSummaryWithFlexibleSpacing = `
正文内容
<SCENE>山庄 - 夜晚</SCENE>
<details>
<summary>摘要</summary>
小梦子在山庄里继续调查。
</details>`;

assert.equal(
    hasSummaryTags(completeSummaryWithFlexibleSpacing),
    true,
    'hasSummaryTags should accept case-insensitive tags and whitespace between details/summary',
);

assert.deepEqual(
    findMissingSummaryMessages([
        {
            mes: completeSummaryWithFlexibleSpacing,
            extra: { api: 'openai' },
        },
    ]),
    [],
    'findMissingSummaryMessages should not report messages that already have a valid summary block',
);

assert.equal(
    insertSummaryBlock(
        completeSummaryWithFlexibleSpacing,
        '<scene>补写地点 - 补写时间</scene>\n<details><summary>摘要</summary>\n不应重复插入。\n</details>',
    ),
    completeSummaryWithFlexibleSpacing,
    'insertSummaryBlock should not duplicate an existing summary block',
);

assert.equal(
    normalizeSummaryBlock(
        '<scene>京都 - 清晨</scene>\n<details><summary>摘要</summary>\n小梦子和千纱准备参加入学式。\n</summary>\n</details>',
    ),
    '<scene>京都 - 清晨</scene>\n<details><summary>摘要</summary>\n小梦子和千纱准备参加入学式。\n</details>',
    'normalizeSummaryBlock should recover when the model incorrectly emits a closing summary tag',
);

console.log('ST-Summary-Patcher core tests passed');
