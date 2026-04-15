import * as vscode from "vscode";
import { LogEditorProvider } from "./providers/logEditorProvider";

async function openWithViewer(targetUri?: vscode.Uri): Promise<void> {
  const uri = targetUri ?? vscode.window.activeTextEditor?.document.uri;
  if (!uri) {
    void vscode.window.showWarningMessage("Universal Log Reader: No active file to open.");
    return;
  }

  await vscode.commands.executeCommand(
    "vscode.openWith",
    uri,
    LogEditorProvider.viewType,
    { preview: false }
  );
}

async function openWithStandardEditor(targetUri?: vscode.Uri): Promise<void> {
  const uri = targetUri ?? vscode.window.activeTextEditor?.document.uri;
  if (!uri) {
    void vscode.window.showWarningMessage("Universal Log Reader: No active file to open.");
    return;
  }

  await vscode.commands.executeCommand("vscode.open", uri, {
    preview: false
  });
}

export function activate(context: vscode.ExtensionContext): void {
  const provider = new LogEditorProvider(context);

  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(LogEditorProvider.viewType, provider, {
      webviewOptions: {
        retainContextWhenHidden: true
      },
      supportsMultipleEditorsPerDocument: true
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("universalLogReader.openViewer", async (uri?: vscode.Uri) => {
      try {
        await openWithViewer(uri);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        void vscode.window.showErrorMessage(`Universal Log Reader failed to open: ${message}`);
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("universalLogReader.openStandardEditor", async (uri?: vscode.Uri) => {
      try {
        await openWithStandardEditor(uri);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        void vscode.window.showErrorMessage(`Universal Log Reader failed to open standard editor: ${message}`);
      }
    })
  );
}

export function deactivate(): void {}
