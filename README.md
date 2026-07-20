# ST-Summary-Patcher

SillyTavern third-party extension for finding assistant messages that are missing `<scene>` and `<details><summary>摘要</summary>` summary blocks, generating a replacement summary with the current SillyTavern API settings, previewing it, and writing it back to the current chat.

## Features

- Adds a "聊天摘要检查" button to the chat UI.
- Scans the current chat for model replies that are missing summary blocks.
- Skips user messages, system messages, opening messages, and messages starting with `【重要历史情节】`.
- Generates summaries with SillyTavern's current API settings.
- Lets you preview and edit generated summaries before writing them back.
- Keeps the summary prompt editable in extension settings.
- Supports configurable generation length to avoid truncated `</details>` tags.
- Normalizes common model formatting mistakes, such as an extra closing `</summary>` tag.

## Installation

In SillyTavern, install this extension from:

```text
https://github.com/sxzzmine/ST-Summary-Patcher
```

After installation, reload SillyTavern and open the extensions menu. Use "聊天摘要检查" to scan the current chat.

## Settings

- `摘要生成提示词模板`: Prompt template used to generate the summary. Use `{{source}}` where the message text should be inserted.
- `生成最大长度`: Maximum generation length for summary generation. Increase this if the model output is truncated before `</details>`.

## Notes

This extension writes directly to the current chat message after confirmation. Preview the generated summary before clicking "确认写入".
