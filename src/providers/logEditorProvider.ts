import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { parseLog } from "../parsing/entryParser";
import { ParseOptions, ParseResult, WebviewInboundMessage, WebviewOutboundMessage } from "../types/logTypes";

class LogDocument implements vscode.CustomDocument {
  constructor(public readonly uri: vscode.Uri) {}
  dispose(): void {}
}

export class LogEditorProvider implements vscode.CustomReadonlyEditorProvider<LogDocument> {
  public static readonly viewType = "universalLogReader.logViewer";

  constructor(private readonly context: vscode.ExtensionContext) {}

  async openCustomDocument(uri: vscode.Uri): Promise<LogDocument> {
    return new LogDocument(uri);
  }

  async resolveCustomEditor(
    document: LogDocument,
    webviewPanel: vscode.WebviewPanel
  ): Promise<void> {
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, "src", "webview")
      ]
    };

    webviewPanel.webview.html = this.getHtml(webviewPanel.webview);

    const parseAndSend = async () => {
      const parsed = await this.parseDocument(document.uri);
      const message: WebviewOutboundMessage = {
        type: "loadEntries",
        payload: parsed
      };
      await webviewPanel.webview.postMessage(message);
    };

    webviewPanel.webview.onDidReceiveMessage(async (msg: WebviewInboundMessage) => {
      if (msg.type === "ready") {
        await parseAndSend();
        return;
      }

      if (msg.type === "copySql") {
        const parsed = await this.parseDocument(document.uri);
        const entry = parsed.entries.find((item) => item.id === msg.payload.entryId);
        const block = entry?.blocks[msg.payload.blockIndex];
        if (block?.type === "sql") {
          await vscode.env.clipboard.writeText(block.formatted);
          void vscode.window.setStatusBarMessage("Universal Log Reader: SQL copied", 2000);
        }
        return;
      }

      if (msg.type === "filter") {
        // Filtering is currently done in webview for responsiveness.
        return;
      }
    });
  }

  private async parseDocument(uri: vscode.Uri): Promise<ParseResult> {
    const text = await fs.readFile(uri.fsPath, "utf8");
    const config = vscode.workspace.getConfiguration("universalLogReader");

    const options: ParseOptions = {
      titleMaxLength: config.get<number>("titleMaxLength", 120),
      maxEntries: config.get<number>("maxEntries", 10000)
    };

    return parseLog(text, options);
  }

  private getHtml(webview: vscode.Webview): string {
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, "src", "webview", "styles.css")
    );
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, "src", "webview", "main.js")
    );

    const nonce = Date.now().toString(36);

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>Universal Log Reader</title>
</head>
<body>
  <header>
    <strong>Universal Log Reader</strong>
    <div class="controls">
      <input id="query" type="text" placeholder="Filter text" />
      <select id="level">
        <option value="all">All levels</option>
        <option value="critical">Critical</option>
        <option value="error">Error</option>
        <option value="warn">Warn</option>
        <option value="info">Info</option>
        <option value="debug">Debug</option>
        <option value="unknown">Unknown</option>
      </select>
      <span id="count" class="kpi">Loading...</span>
    </div>
    <div id="truncate" class="kpi hidden"></div>
  </header>
  <main id="list"></main>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
