/*
 * Codexus PDF for HarmonyOS.
 * The complete Codexus PDF interface runs inside ArkWeb and is served from the
 * bundled rawfile/www folder through a private https origin, so ES modules and
 * the PDF engine worker load exactly as they do on the web.
 */
import { webview } from '@kit.ArkWeb';
import { picker, fileIo } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import { common } from '@kit.AbilityKit';
import { promptAction } from '@kit.ArkUI';

const ORIGIN = 'https://app.codexus.local/';

const MIME: Record<string, string> = {
  'html': 'text/html', 'js': 'text/javascript', 'mjs': 'text/javascript', 'css': 'text/css',
  'json': 'application/json', 'webmanifest': 'application/manifest+json', 'png': 'image/png',
  'ico': 'image/x-icon', 'svg': 'image/svg+xml', 'bcmap': 'application/octet-stream',
  'pfb': 'application/octet-stream', 'ttf': 'font/ttf', 'wasm': 'application/wasm'
};

class NativeBridge {
  private ctx: common.UIAbilityContext;

  constructor(ctx: common.UIAbilityContext) {
    this.ctx = ctx;
  }

  /** Called from the web layer: saves a file the user created. */
  saveFile(name: string, mime: string, base64: string): void {
    const bytes: Uint8Array = new util.Base64Helper().decodeSync(base64);
    const options = new picker.DocumentSaveOptions();
    options.newFileNames = [name];
    new picker.DocumentViewPicker(this.ctx).save(options).then((uris: Array<string>) => {
      if (!uris || uris.length === 0) return;
      const file = fileIo.openSync(uris[0], fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
      fileIo.writeSync(file.fd, bytes.buffer as ArrayBuffer);
      fileIo.closeSync(file);
      promptAction.showToast({ message: 'Saved' });
    }).catch(() => {
      promptAction.showToast({ message: 'The file was not saved' });
    });
  }
}

@Entry
@Component
struct Index {
  controller: webview.WebviewController = new webview.WebviewController();
  private ctx: common.UIAbilityContext = AppStorage.get<common.UIAbilityContext>('context') as common.UIAbilityContext;
  private bridge: NativeBridge = new NativeBridge(this.ctx);

  private serve(request: WebResourceRequest): WebResourceResponse | null {
    const url = request.getRequestUrl();
    if (!url.startsWith(ORIGIN)) return null;
    let path = decodeURIComponent(url.substring(ORIGIN.length).split('?')[0].split('#')[0]);
    if (path === '' || path.endsWith('/')) path += 'index.html';
    const response = new WebResourceResponse();
    try {
      const data: Uint8Array = this.ctx.resourceManager.getRawFileContentSync('www/' + path);
      const ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase();
      response.setResponseData(data.buffer as ArrayBuffer);
      response.setResponseMimeType(MIME[ext] ?? 'application/octet-stream');
      response.setResponseEncoding('utf-8');
      response.setResponseCode(200);
      response.setReasonMessage('OK');
      response.setResponseHeader([{ headerKey: 'Access-Control-Allow-Origin', headerValue: '*' }]);
    } catch (e) {
      response.setResponseData('');
      response.setResponseCode(404);
      response.setReasonMessage('Not Found');
    }
    response.setResponseIsReady(true);
    return response;
  }

  build() {
    Column() {
      Web({ src: ORIGIN + 'index.html', controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .fileAccess(false)
        .javaScriptProxy({
          object: this.bridge,
          name: 'codexusHarmony',
          methodList: ['saveFile'],
          controller: this.controller
        })
        .onInterceptRequest((event) => event ? this.serve(event.request) : null)
        .onShowFileSelector((event) => {
          if (!event) return false;
          const accept = event.fileSelector.getAcceptType().join(',');
          const options = new picker.DocumentSelectOptions();
          options.maxSelectNumber = event.fileSelector.getMode() === FileSelectorMode.FileOpenMultipleMode ? 50 : 1;
          if (accept.includes('pdf')) options.fileSuffixFilters = ['PDF|.pdf'];
          else if (accept.includes('image')) options.fileSuffixFilters = ['Images|.png,.jpg,.jpeg,.webp,.gif,.bmp'];
          new picker.DocumentViewPicker(this.ctx).select(options).then((uris: Array<string>) => {
            event.result.handleFileList(uris);
          }).catch(() => event.result.handleFileList([]));
          return true;
        })
        .width('100%')
        .height('100%')
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#F6F6F9')
  }
}
