import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { parseLog } from "../parsing/entryParser";
import {
  ParseOptions,
  ParseResult,
  WebviewInboundMessage,
  WebviewOutboundErrorMessage,
  WebviewOutboundMessage
} from "../types/logTypes";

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

    let latestParsed: ParseResult | undefined;

    const parseAndSend = async () => {
      try {
        const parsed = await this.parseDocument(document.uri);
        latestParsed = parsed;
        const message: WebviewOutboundMessage = {
          type: "loadEntries",
          payload: parsed
        };
        await webviewPanel.webview.postMessage(message);
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        const failMessage: WebviewOutboundErrorMessage = {
          type: "loadError",
          payload: {
            message: text
          }
        };
        await webviewPanel.webview.postMessage(failMessage);
      }
    };

    let timeout: NodeJS.Timeout | undefined;
    const scheduleParse = () => {
      if (timeout) {
        clearTimeout(timeout);
      }
      timeout = setTimeout(() => {
        void parseAndSend();
      }, 200);
    };

    const folder = path.dirname(document.uri.fsPath);
    const fileName = path.basename(document.uri.fsPath);
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(folder, fileName)
    );

    watcher.onDidChange(() => scheduleParse());
    watcher.onDidCreate(() => scheduleParse());

    webviewPanel.webview.onDidReceiveMessage(async (msg: WebviewInboundMessage) => {
      if (msg.type === "ready") {
        await parseAndSend();
        return;
      }

      const ensureParsed = async (): Promise<ParseResult> => {
        if (latestParsed) {
          return latestParsed;
        }
        const parsed = await this.parseDocument(document.uri);
        latestParsed = parsed;
        return parsed;
      };

      if (msg.type === "copySql") {
        const parsed = await ensureParsed();
        const entry = parsed.entries.find((item) => item.id === msg.payload.entryId);
        const block = entry?.blocks[msg.payload.blockIndex];
        if (block?.type === "sql") {
          await vscode.env.clipboard.writeText(block.formatted);
          void vscode.window.setStatusBarMessage("Universal Log Reader: SQL copied", 2000);
        }
        return;
      }

      if (msg.type === "copyEntry") {
        const parsed = await ensureParsed();
        const entry = parsed.entries.find((item) => item.id === msg.payload.entryId);
        if (entry) {
          await vscode.env.clipboard.writeText(entry.raw);
          void vscode.window.setStatusBarMessage("Universal Log Reader: Entry copied", 2000);
        }
        return;
      }

      if (msg.type === "openRange") {
        const textDoc = await vscode.workspace.openTextDocument(document.uri);
        const editor = await vscode.window.showTextDocument(textDoc, {
          preview: false,
          preserveFocus: false,
          viewColumn: vscode.ViewColumn.Beside
        });

        const startLine = Math.max(0, msg.payload.lineStart - 1);
        const endLine = Math.max(startLine, msg.payload.lineEnd - 1);
        const start = new vscode.Position(startLine, 0);
        const endChar = textDoc.lineAt(endLine).range.end.character;
        const end = new vscode.Position(endLine, endChar);
        const range = new vscode.Range(start, end);
        editor.selection = new vscode.Selection(start, end);
        editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
        return;
      }

      if (msg.type === "filter") {
        // Filtering is currently done in webview for responsiveness.
        return;
      }
    });

    webviewPanel.onDidDispose(() => {
      watcher.dispose();
      if (timeout) {
        clearTimeout(timeout);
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
    <div class="title-row">
      <strong>Universal Log Reader</strong>
      <span id="count" class="kpi">Loading...</span>
    </div>
    <div class="controls">
      <div class="controls-left">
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
      </div>
      <div class="controls-right">
        <input id="fromTime" type="datetime-local" title="From" />
        <input id="toTime" type="datetime-local" title="To" />
        <label class="toggle-wrap" for="autoTail">
          <input id="autoTail" type="checkbox" checked />
          Auto-tail
        </label>
      </div>
    </div>
    <div id="truncate" class="kpi hidden"></div>
  </header>
  <main id="list"></main>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
