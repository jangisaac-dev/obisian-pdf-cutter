"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFile } = require("child_process");

const {
  FuzzySuggestModal,
  loadPdfJs,
  MarkdownView,
  Modal,
  Notice,
  Platform,
  Plugin,
  PluginSettingTab,
  Setting
} = require("obsidian");

const COMMAND_ID_INSERT_ALL = "insert-pdf-all-pages-as-images";
const COMMAND_ID_INSERT_SELECTED = "insert-pdf-selected-pages-as-images";
const BLANK_PAGE_INK_THRESHOLD = 0.0003;
const DEFAULT_PARALLEL_RENDER_COUNT = 2;
const MIN_PARALLEL_RENDER_COUNT = 1;
const MAX_PARALLEL_RENDER_COUNT = 8;

const DEFAULT_SETTINGS = {
  renderDpi: 300,
  parallelRenderCount: DEFAULT_PARALLEL_RENDER_COUNT,
  fileNamePattern: "{pdfBase}-p{page3}.png",
  insertBlankLineBetweenImages: true,
  saveSubfolder: "",
  quickHotkey: "",
  renderIntent: "auto",
  externalRenderFallbackMode: "auto",
  compatibilityRenderMode: true,
  debugMode: true
};

class PdfFileSuggestModal extends FuzzySuggestModal {
  constructor(app, files, onResolve) {
    super(app);
    this.files = files;
    this.onResolve = onResolve;
    this.hasResolved = false;
    this.closeResolveTimer = null;
    this.setPlaceholder("삽입할 PDF 파일을 선택하세요");
  }

  getItems() {
    return this.files;
  }

  getItemText(file) {
    return file.path;
  }

  onChooseItem(item, _evt) {
    if (this.closeResolveTimer) {
      window.clearTimeout(this.closeResolveTimer);
      this.closeResolveTimer = null;
    }
    this.resolve(item);
  }

  onClose() {
    this.contentEl.empty();
    this.closeResolveTimer = window.setTimeout(() => {
      this.closeResolveTimer = null;
      this.resolve(null);
    }, 0);
  }

  resolve(file) {
    if (this.hasResolved) return;
    this.hasResolved = true;
    this.onResolve(file);
  }
}

class HotkeyCaptureModal extends Modal {
  constructor(app, onCapture, onCancel) {
    super(app);
    this.onCapture = onCapture;
    this.onCancel = onCancel;
    this.didCapture = false;
    this.keyHandler = null;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "단축키 캡처" });
    contentEl.createEl("p", {
      text: "원하시는 단축키 조합을 누르세요. Esc를 누르면 취소됩니다.",
      cls: "setting-item-description"
    });

    this.keyHandler = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.close();
        return;
      }

      const spec = hotkeySpecFromEvent(event);
      if (!spec) return;

      event.preventDefault();
      event.stopPropagation();
      this.didCapture = true;
      this.onCapture(spec);
      this.close();
    };

    window.addEventListener("keydown", this.keyHandler, { capture: true });
  }

  onClose() {
    if (this.keyHandler) {
      window.removeEventListener("keydown", this.keyHandler, { capture: true });
    }
    this.contentEl.empty();
    if (!this.didCapture && this.onCancel) {
      this.onCancel();
    }
  }
}

class PageRangeInputModal extends Modal {
  constructor(app, totalPages, initialValue, onResolve) {
    super(app);
    this.totalPages = totalPages;
    this.initialValue = initialValue || "";
    this.onResolve = onResolve;
    this.hasResolved = false;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "삽입할 페이지 선택" });
    contentEl.createEl("p", {
      text: `예: 1,3,5-7 · 비워두면 전체 페이지를 삽입합니다. (총 ${this.totalPages}페이지)`,
      cls: "setting-item-description"
    });

    const inputEl = contentEl.createEl("input", { type: "text" });
    inputEl.addClass("prompt-input");
    inputEl.placeholder = `1-${this.totalPages}`;
    inputEl.value = this.initialValue;

    const buttonRow = contentEl.createDiv({ cls: "modal-button-container" });
    const submitButton = buttonRow.createEl("button", { text: "삽입" });
    submitButton.addClass("mod-cta");
    const cancelButton = buttonRow.createEl("button", { text: "취소" });

    const submit = () => {
      this.resolve(inputEl.value);
      this.close();
    };

    submitButton.addEventListener("click", submit);
    cancelButton.addEventListener("click", () => {
      this.close();
    });
    inputEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submit();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        this.close();
      }
    });

    window.setTimeout(() => {
      inputEl.focus();
      inputEl.select();
    }, 0);
  }

  onClose() {
    this.contentEl.empty();
    if (!this.hasResolved) {
      this.resolve(null);
    }
  }

  resolve(value) {
    if (this.hasResolved) return;
    this.hasResolved = true;
    this.onResolve(value);
  }
}

class PdfSlideImageInserterPlugin extends Plugin {
  async onload() {
    try {
      await this.loadSettings();
      this.isProcessing = false;
      this.isHotkeyCaptureMode = false;
      this.hotkeySpec = parseHotkeySpec(this.settings.quickHotkey);

      this.addCommand({
        id: COMMAND_ID_INSERT_ALL,
        name: "Insert PDF (Choose Pages as Images)",
        callback: () => {
          this.logDebug("command invoked: Insert PDF (Choose Pages as Images)");
          void this.runInsertSelectedPagesFromActiveEditor();
        }
      });

      this.addCommand({
        id: COMMAND_ID_INSERT_SELECTED,
        name: "Insert PDF (Selected Pages as Images)",
        callback: () => {
          this.logDebug("command invoked: Insert PDF (Selected Pages as Images)");
          void this.runInsertSelectedPagesFromActiveEditor();
        }
      });

      this.addCommand({
        id: "pdf-slide-image-inserter-debug-status",
        name: "PDF Slide Image Inserter: Show Debug Status",
        callback: () => {
          const context = this.getActiveEditorContext();
          new Notice(
            `PDF Slide Image Inserter v${this.manifest.version} | editor=${context ? "active" : "none"} | hotkey=${formatHotkeyForDisplay(this.settings.quickHotkey)} | intent=${this.settings.renderIntent} | ext=${this.settings.externalRenderFallbackMode} | compat=${this.settings.compatibilityRenderMode ? "on" : "off"}`
          );
          this.logDebug("debug status shown", {
            hasEditorContext: Boolean(context),
            saveSubfolder: this.settings.saveSubfolder,
            renderDpi: this.settings.renderDpi,
            parallelRenderCount: this.settings.parallelRenderCount,
            renderIntent: this.settings.renderIntent,
            externalRenderFallbackMode: this.settings.externalRenderFallbackMode,
            compatibilityRenderMode: this.settings.compatibilityRenderMode
          });
        }
      });

      this.addRibbonIcon("image-file", "Insert PDF (Choose Pages as Images)", () => {
        this.logDebug("ribbon icon clicked");
        void this.runInsertSelectedPagesFromActiveEditor();
      });

      this.addSettingTab(new PdfSlideImageInserterSettingTab(this.app, this));

      if (typeof window !== "undefined") {
        this.registerDomEvent(
          window,
          "keydown",
          (event) => {
            void this.handleConfiguredHotkey(event);
          },
          { capture: true }
        );
      } else {
        this.logDebug("window object unavailable; global hotkey listener skipped");
      }

      this.logDebug(`plugin loaded (v${this.manifest.version})`);
    } catch (error) {
      console.error("[pdf-slide-image-inserter] onload failed:", error);
      new Notice(`PDF Slide Image Inserter 로드 실패: ${error?.message || "알 수 없는 오류"}`, 10000);
    }
  }

  onunload() {
    this.setStatus("");
  }

  async loadSettings() {
    let loaded = null;
    try {
      loaded = await this.loadData();
    } catch (error) {
      console.error("[pdf-slide-image-inserter] loadData failed:", error);
      loaded = null;
    }
    this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded || {});
    this.settings.renderDpi = clampNumber(this.settings.renderDpi, 72, 600, DEFAULT_SETTINGS.renderDpi);
    this.settings.parallelRenderCount = normalizeParallelRenderCount(this.settings.parallelRenderCount);
    this.settings.fileNamePattern = normalizePattern(this.settings.fileNamePattern);
    this.settings.saveSubfolder = normalizeFolder(this.settings.saveSubfolder);
    this.settings.quickHotkey = normalizeHotkeyInput(this.settings.quickHotkey);
    this.settings.renderIntent = normalizeRenderIntent(this.settings.renderIntent);
    this.settings.externalRenderFallbackMode = normalizeExternalRenderFallbackMode(this.settings.externalRenderFallbackMode);
    this.settings.compatibilityRenderMode = Boolean(this.settings.compatibilityRenderMode);
    this.settings.debugMode = Boolean(this.settings.debugMode);
  }

  async saveSettings() {
    await this.saveData(this.settings);
    this.hotkeySpec = parseHotkeySpec(this.settings.quickHotkey);
  }

  logDebug(message, detail) {
    if (!this.settings || !this.settings.debugMode) return;
    if (typeof detail === "undefined") {
      console.info(`[pdf-slide-image-inserter] ${message}`);
      return;
    }
    console.info(`[pdf-slide-image-inserter] ${message}`, detail);
  }

  setStatus(text) {
    if (!this.statusBarItemEl) return;
    this.statusBarItemEl.setText(text ? `PDF Slides: ${text}` : "");
  }

  getActiveEditorContext() {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || !view.file || !view.editor) return null;
    return { editor: view.editor, file: view.file };
  }

  async runInsertAllPagesFromActiveEditor() {
    const context = this.getActiveEditorContext();
    if (!context) {
      new Notice("활성화된 Markdown 편집기가 없습니다. 노트를 편집 모드로 연 뒤 다시 시도하세요.");
      return;
    }
    await this.runInsertAllPages(context);
  }

  async runInsertSelectedPagesFromActiveEditor() {
    const context = this.getActiveEditorContext();
    if (!context) {
      new Notice("활성화된 Markdown 편집기가 없습니다. 노트를 편집 모드로 연 뒤 다시 시도하세요.");
      return;
    }
    await this.runInsertSelectedPages(context);
  }

  async runInsertAllPages(context) {
    await this.runInsertPages(context, "all");
  }

  async runInsertSelectedPages(context) {
    await this.runInsertPages(context, "selected");
  }

  async runInsertPages(context, selectionMode) {
    const mode = selectionMode === "selected" ? "selected" : "all";
    this.logDebug("runInsertPages start", {
      sourceFile: context?.file?.path,
      mode
    });

    if (this.isProcessing) {
      new Notice("이미 PDF 페이지 삽입 작업이 진행 중입니다.");
      return;
    }

    const pdfFile = await this.pickPdfFromVault();
    this.logDebug("pdf pick result", { selectedPath: pdfFile ? pdfFile.path : null, mode });
    if (!pdfFile) {
      new Notice("PDF 선택이 취소되었습니다.");
      return;
    }

    this.isProcessing = true;
    let pdfDocument = null;

    try {
      const binary = await this.app.vault.readBinary(pdfFile);
      const pdfjsLib = await this.getPdfJsLib();
      const documentData = new Uint8Array(binary);
      pdfDocument = await this.loadPdfDocumentWithFontFallback(pdfjsLib, documentData);
      const pdfAbsolutePath = this.resolveAbsoluteVaultPath(pdfFile.path);
      const externalRenderer = await this.resolveExternalRenderer();
      const totalPages = pdfDocument.numPages || 0;
      if (totalPages <= 0) {
        new Notice("페이지가 없는 PDF입니다.");
        return;
      }

      const targetPages =
        mode === "selected"
          ? await this.promptPageNumbers(totalPages)
          : createSequentialPageNumbers(totalPages);
      if (!targetPages || targetPages.length === 0) {
        new Notice("페이지 선택이 취소되었습니다.");
        return;
      }

      const targetCount = targetPages.length;
      const pageLabel = mode === "selected" ? `${targetCount}/${totalPages}페이지 선택` : `${totalPages}페이지`;
      this.logDebug("page selection resolved", {
        mode,
        totalPages,
        targetCount,
        pages: summarizePageNumbers(targetPages)
      });

      new Notice(`변환 시작: ${pdfFile.name} (${pageLabel})`, 3500);
      this.setStatus(`처리 중 0/${targetCount}`);

      const plannedSaveTargets = this.planSaveTargets(targetPages, pdfFile.basename, context.file.path);
      let processedCount = 0;
      const pageResults = await mapWithConcurrency(
        plannedSaveTargets,
        this.settings.parallelRenderCount,
        async (plannedPage) => {
          try {
            const created = await this.renderAndSavePage(
              plannedPage,
              pdfDocument,
              pdfjsLib,
              externalRenderer,
              pdfAbsolutePath
            );
            return { pageNumber: plannedPage.pageNumber, path: created.path, failed: false };
          } catch (error) {
            console.error("[pdf-slide-image-inserter] page failed:", plannedPage.pageNumber, error);
            return { pageNumber: plannedPage.pageNumber, path: null, failed: true };
          } finally {
            processedCount += 1;
            if (processedCount === 1 || processedCount === targetCount || processedCount % 5 === 0) {
              this.setStatus(`처리 중 ${processedCount}/${targetCount}`);
            }
            await yieldToUI();
          }
        }
      );

      const insertedPaths = pageResults.filter((result) => !result.failed && result.path).map((result) => result.path);
      const failedPages = pageResults.filter((result) => result.failed).map((result) => result.pageNumber);

      if (insertedPaths.length > 0) {
        const markdown = buildEmbedMarkdown(insertedPaths, this.settings.insertBlankLineBetweenImages);
        context.editor.replaceRange(markdown, context.editor.getCursor());
      }

      const failSummary =
        failedPages.length > 0
          ? `, 실패 ${failedPages.length}페이지 (${failedPages.join(", ")})`
          : "";
      new Notice(`삽입 완료: 성공 ${insertedPaths.length}/${targetCount}${failSummary}`, 9000);
    } catch (error) {
      console.error("[pdf-slide-image-inserter] fatal error:", error);
      new Notice(`PDF 처리 실패: ${error?.message || "알 수 없는 오류"}`, 8000);
    } finally {
      if (pdfDocument) {
        try {
          if (typeof pdfDocument.cleanup === "function") pdfDocument.cleanup();
          if (typeof pdfDocument.destroy === "function") await pdfDocument.destroy();
        } catch (cleanupError) {
          console.error("[pdf-slide-image-inserter] cleanup failed:", cleanupError);
        }
      }
      this.setStatus("준비됨");
      this.isProcessing = false;
    }
  }

  async promptPageNumbers(totalPages) {
    let initialValue = "";
    while (true) {
      const rawInput = await new Promise((resolve) => {
        const modal = new PageRangeInputModal(this.app, totalPages, initialValue, resolve);
        modal.open();
      });
      if (rawInput === null) {
        return null;
      }

      const normalized = String(rawInput || "").trim();
      if (!normalized) {
        return createSequentialPageNumbers(totalPages);
      }

      try {
        return parsePageRangeInput(normalized, totalPages);
      } catch (error) {
        initialValue = normalized;
        new Notice(`페이지 범위 오류: ${error?.message || "형식을 확인하세요."}`, 6000);
      }
    }
  }

  async pickPdfFromVault() {
    const files = this.app.vault.getFiles().filter((file) => file.extension.toLowerCase() === "pdf");
    this.logDebug("pdf files scanned", { count: files.length });
    if (files.length === 0) {
      new Notice("Vault 내 PDF 파일이 없습니다.");
      return null;
    }

    return new Promise((resolve) => {
      const modal = new PdfFileSuggestModal(this.app, files, resolve);
      modal.open();
    });
  }

  async getPdfJsLib() {
    if (window.pdfjsLib && typeof window.pdfjsLib.getDocument === "function") {
      return window.pdfjsLib;
    }

    if (typeof loadPdfJs === "function") {
      const loaded = await loadPdfJs();
      if (loaded && typeof loaded.getDocument === "function") {
        return loaded;
      }
    }

    if (window.pdfjsLib && typeof window.pdfjsLib.getDocument === "function") {
      return window.pdfjsLib;
    }

    throw new Error("PDF.js를 불러오지 못했습니다. Obsidian을 1.5 이상으로 업데이트 후 다시 시도하세요.");
  }

  async loadPdfDocumentWithFontFallback(pdfjsLib, documentData) {
    let defaultTask = null;
    try {
      defaultTask = pdfjsLib.getDocument({ data: documentData });
      const defaultDocument = await defaultTask.promise;
      this.logDebug("pdf loaded with default mode");
      return defaultDocument;
    } catch (defaultError) {
      this.logDebug("default pdf load failed; retrying robust font fallback mode", {
        message: defaultError?.message || String(defaultError)
      });
      if (defaultTask && typeof defaultTask.destroy === "function") {
        try {
          await defaultTask.destroy();
        } catch (_cleanupError) {
          // Ignore cleanup errors from failed loading task.
        }
      }
    }

    const robustTask = pdfjsLib.getDocument({
      data: documentData,
      useSystemFonts: true,
      disableFontFace: true,
      stopAtErrors: false,
      fontExtraProperties: true
    });
    const robustDocument = await robustTask.promise;
    this.logDebug("pdf loaded with robust font fallback mode");
    return robustDocument;
  }

  resolveAbsoluteVaultPath(vaultRelativePath) {
    const adapter = this.app?.vault?.adapter;
    if (!adapter || typeof adapter.getBasePath !== "function") return null;
    const basePath = adapter.getBasePath();
    if (!basePath) return null;
    return path.join(basePath, ...String(vaultRelativePath || "").split("/").filter(Boolean));
  }

  async resolveExternalRenderer() {
    const mode = this.settings.externalRenderFallbackMode;
    if (mode === "off") return null;

    const pdftoppmPath = findExecutablePath("pdftoppm");
    if (pdftoppmPath) {
      return { tool: "pdftoppm", execPath: pdftoppmPath };
    }

    const pdftocairoPath = findExecutablePath("pdftocairo");
    if (pdftocairoPath) {
      return { tool: "pdftocairo", execPath: pdftocairoPath };
    }

    if (mode === "force") {
      new Notice("외부 렌더 강제 모드지만 pdftoppm/pdftocairo를 찾지 못했습니다. PDF.js로 진행합니다.");
    }
    this.logDebug("external renderer unavailable");
    return null;
  }

  async tryRenderPageWithExternalRenderer(renderer, pdfAbsolutePath, pageNumber, dpi) {
    if (!renderer || !pdfAbsolutePath) return null;

    const tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "obsidian-pdf-slide-"));
    const baseName = `page-${String(pageNumber).padStart(4, "0")}`;
    const outBase = path.join(tempRoot, baseName);
    const args = buildExternalRenderArgs(renderer.tool, pageNumber, dpi, pdfAbsolutePath, outBase);

    try {
      await execFileAsync(renderer.execPath, args, {
        windowsHide: true,
        maxBuffer: 10 * 1024 * 1024
      });
      const outPngPath = `${outBase}.png`;
      const pngBuffer = await fs.promises.readFile(outPngPath);
      return toArrayBuffer(pngBuffer);
    } catch (error) {
      this.logDebug("external renderer failed", {
        pageNumber,
        tool: renderer.tool,
        message: error?.message || String(error)
      });
      return null;
    } finally {
      await safeRmDir(tempRoot);
    }
  }

  async renderPageToPngBuffer(pdfDocument, pageNumber, dpi, pdfjsLib) {
    const page = await pdfDocument.getPage(pageNumber);
    const scale = clampNumber(dpi, 72, 600, DEFAULT_SETTINGS.renderDpi) / 72;
    const viewport = page.getViewport({ scale });
    const intents = resolveRenderIntents(this.settings.renderIntent);
    const candidates = [];
    let lastError = null;
    const annotationMode = getPdfAnnotationMode(pdfjsLib);
    const textStats = await getPageTextStats(page);

    try {
      for (const intent of intents) {
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));

        const context2d = getCanvasContext2d(canvas);
        if (!context2d) {
          canvas.width = 0;
          canvas.height = 0;
          throw new Error("Canvas 2D 컨텍스트를 생성할 수 없습니다.");
        }
        paintSolidBackground(context2d, canvas.width, canvas.height);

        let outputCanvas = canvas;
        try {
          const renderOptions = {
            canvasContext: context2d,
            viewport,
            intent,
            background: "rgb(255,255,255)"
          };
          if (typeof annotationMode === "number") {
            renderOptions.annotationMode = annotationMode;
          }

          await page.render(renderOptions).promise;

          if (this.settings.compatibilityRenderMode) {
            const stabilized = cloneCanvasViaImageData(canvas);
            if (stabilized) {
              outputCanvas = stabilized;
            } else {
              this.logDebug("compatibility render fallback skipped (imageData clone unavailable)", {
                pageNumber,
                intent
              });
            }
          }

          const qualityScore = estimateInkCoverage(outputCanvas);
          const blob = await canvasToPngBlob(outputCanvas);
          const buffer = await blob.arrayBuffer();
          candidates.push({ intent, qualityScore, buffer });
        } catch (error) {
          lastError = error;
          this.logDebug("render intent failed", {
            pageNumber,
            intent,
            message: error?.message || String(error)
          });
        } finally {
          if (outputCanvas !== canvas) {
            outputCanvas.width = 0;
            outputCanvas.height = 0;
          }
          canvas.width = 0;
          canvas.height = 0;
        }
      }

      if (candidates.length === 0) {
        if (lastError) throw lastError;
        throw new Error("페이지 렌더 결과를 생성하지 못했습니다.");
      }

      const chosen = chooseBestRenderCandidate(candidates);
      if (candidates.length > 1 && chosen.intent !== intents[0]) {
        this.logDebug("render intent switched by quality score", {
          pageNumber,
          requested: intents[0],
          selected: chosen.intent,
          candidates: candidates.map((candidate) => ({
            intent: candidate.intent,
            qualityScore: Number(candidate.qualityScore.toFixed(6))
          }))
        });
      }
      return {
        buffer: chosen.buffer,
        qualityScore: chosen.qualityScore,
        source: `pdfjs-${chosen.intent}`,
        textStats
      };
    } finally {
      if (typeof page.cleanup === "function") {
        try {
          page.cleanup();
        } catch (cleanupError) {
          this.logDebug("page cleanup failed", {
            pageNumber,
            message: cleanupError?.message || String(cleanupError)
          });
        }
      }
    }
  }

  planSaveTargets(pageNumbers, pdfBaseName, sourcePath) {
    const requestedTargets = pageNumbers.map((pageNumber) => {
      const fileName = this.buildOutputFileName(pdfBaseName, pageNumber);
      return {
        pageNumber,
        requestedPath: this.buildRequestedSavePath(fileName, sourcePath, pdfBaseName)
      };
    });

    return reserveUniquePaths(requestedTargets, (candidate) => Boolean(this.app.vault.getAbstractFileByPath(candidate)));
  }

  buildRequestedSavePath(fileName, sourcePath, pdfBaseName) {
    const subfolder = normalizeFolder(this.settings.saveSubfolder);
    if (!subfolder) {
      return this.app.fileManager.getAvailablePathForAttachment(fileName, sourcePath);
    }

    const sourceDir = getParentFolderPath(sourcePath);
    const safePdfFolder = sanitizeFileName(pdfBaseName || "pdf");
    const targetFolderBase = sourceDir ? `${sourceDir}/${subfolder}` : subfolder;
    const targetFolder = `${targetFolderBase}/${safePdfFolder}`;
    return `${targetFolder}/${fileName}`;
  }

  async renderAndSavePage(plannedPage, pdfDocument, pdfjsLib, externalRenderer, pdfAbsolutePath) {
    const pageNumber = plannedPage.pageNumber;
    let renderResult = null;
    let usedExternalAsPrimary = false;
    const prefersExternalRender =
      (this.settings.externalRenderFallbackMode === "auto" ||
        this.settings.externalRenderFallbackMode === "force") &&
      externalRenderer &&
      pdfAbsolutePath;

    if (prefersExternalRender) {
      const externalBuffer = await this.tryRenderPageWithExternalRenderer(
        externalRenderer,
        pdfAbsolutePath,
        pageNumber,
        this.settings.renderDpi
      );
      if (externalBuffer) {
        usedExternalAsPrimary = true;
        renderResult = {
          buffer: externalBuffer,
          qualityScore: 1,
          source:
            this.settings.externalRenderFallbackMode === "force"
              ? `${externalRenderer.tool}-force`
              : `${externalRenderer.tool}-auto-primary`
        };
        this.logDebug("external renderer used as primary page renderer", {
          pageNumber,
          tool: externalRenderer.tool,
          mode: this.settings.externalRenderFallbackMode
        });
      }
    }

    if (!renderResult) {
      renderResult = await this.renderPageToPngBuffer(
        pdfDocument,
        pageNumber,
        this.settings.renderDpi,
        pdfjsLib
      );
    }

    if (
      !usedExternalAsPrimary &&
      this.settings.externalRenderFallbackMode === "auto" &&
      externalRenderer &&
      pdfAbsolutePath &&
      shouldUseExternalRenderFallback(renderResult)
    ) {
      const fallback = await this.tryRenderPageWithExternalRenderer(
        externalRenderer,
        pdfAbsolutePath,
        pageNumber,
        this.settings.renderDpi
      );
      if (fallback) {
        this.logDebug("external renderer used for auto fallback page", {
          pageNumber,
          pdfjsCoverage: Number(renderResult.qualityScore.toFixed(6)),
          textChars: renderResult.textStats?.charCount || 0,
          textItems: renderResult.textStats?.itemCount || 0,
          tool: externalRenderer.tool
        });
        renderResult = {
          buffer: fallback,
          qualityScore: 1,
          source: `${externalRenderer.tool}-auto`
        };
      }
    }

    await this.ensureParentFolders(plannedPage.savePath);
    return this.app.vault.createBinary(plannedPage.savePath, renderResult.buffer);
  }

  buildOutputFileName(pdfBaseName, pageNumber) {
    const safePdfBase = sanitizeFileName(pdfBaseName || "pdf");
    const pageRaw = String(pageNumber);
    const page3 = pageRaw.padStart(3, "0");

    let fileName = normalizePattern(this.settings.fileNamePattern);
    fileName = fileName.replaceAll("{pdfBase}", safePdfBase);
    fileName = fileName.replaceAll("{page3}", page3);
    fileName = fileName.replaceAll("{page}", pageRaw);
    fileName = sanitizeFileName(fileName);

    if (!fileName.toLowerCase().endsWith(".png")) {
      fileName = `${fileName}.png`;
    }
    return fileName;
  }

  async resolveSavePath(fileName, sourcePath, pdfBaseName) {
    const requestedPath = this.buildRequestedSavePath(fileName, sourcePath, pdfBaseName);
    return this.makeUniqueVaultPath(requestedPath);
  }

  makeUniqueVaultPath(requestedPath) {
    const normalizedPath = String(requestedPath || "").trim();
    if (!normalizedPath) throw new Error("저장 경로가 비어 있습니다.");
    if (!this.app.vault.getAbstractFileByPath(normalizedPath)) return normalizedPath;

    const slashIdx = normalizedPath.lastIndexOf("/");
    const dotIdx = normalizedPath.lastIndexOf(".");
    const hasExt = dotIdx > slashIdx;
    const base = hasExt ? normalizedPath.slice(0, dotIdx) : normalizedPath;
    const ext = hasExt ? normalizedPath.slice(dotIdx) : "";

    for (let i = 1; i <= 9999; i += 1) {
      const candidate = `${base} ${i}${ext}`;
      if (!this.app.vault.getAbstractFileByPath(candidate)) {
        return candidate;
      }
    }
    throw new Error(`파일명 중복을 해소할 수 없습니다: ${normalizedPath}`);
  }

  async ensureParentFolders(targetPath) {
    const parts = targetPath.split("/");
    if (parts.length <= 1) return;

    parts.pop();
    let currentPath = "";
    for (const part of parts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      const existing = this.app.vault.getAbstractFileByPath(currentPath);
      if (!existing) {
        try {
          await this.app.vault.createFolder(currentPath);
        } catch (error) {
          const racedExisting = this.app.vault.getAbstractFileByPath(currentPath);
          if (!racedExisting || typeof racedExisting.children === "undefined") {
            throw error;
          }
        }
        continue;
      }
      if (typeof existing.children === "undefined") {
        throw new Error(`폴더 경로 충돌: ${currentPath}`);
      }
    }
  }

  async handleConfiguredHotkey(event) {
    if (this.isHotkeyCaptureMode) return;
    if (!this.hotkeySpec) return;
    if (event.defaultPrevented) return;
    if (event.repeat || event.isComposing) return;
    if (shouldIgnoreKeyEvent(event)) return;
    if (!matchesHotkeyEvent(event, this.hotkeySpec)) return;

    const context = this.getActiveEditorContext();
    if (!context) {
      new Notice("Markdown 편집기에서만 단축키를 사용할 수 있습니다.");
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    this.logDebug("configured hotkey matched", {
      hotkey: this.settings.quickHotkey
    });
    window.setTimeout(() => {
      void this.runInsertSelectedPages(context);
    }, 0);
  }

  openHotkeyCaptureDialog(onCaptured) {
    this.isHotkeyCaptureMode = true;
    const modal = new HotkeyCaptureModal(
      this.app,
      async (spec) => {
        try {
          await onCaptured(spec);
        } finally {
          this.isHotkeyCaptureMode = false;
        }
      },
      () => {
        this.isHotkeyCaptureMode = false;
      }
    );
    modal.open();
  }
}

class PdfSlideImageInserterSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "PDF Slide Image Inserter" });

    new Setting(containerEl)
      .setName("Render DPI")
      .setDesc("페이지 이미지 렌더 해상도(72~600). 높을수록 선명하지만 처리 시간이 증가합니다.")
      .addText((text) => {
        text.setPlaceholder(String(DEFAULT_SETTINGS.renderDpi));
        text.setValue(String(this.plugin.settings.renderDpi));
        text.onChange(async (value) => {
          const parsed = Number.parseInt(value, 10);
          this.plugin.settings.renderDpi = clampNumber(parsed, 72, 600, DEFAULT_SETTINGS.renderDpi);
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Parallel render count")
      .setDesc(`동시에 처리할 페이지 수(${MIN_PARALLEL_RENDER_COUNT}~${MAX_PARALLEL_RENDER_COUNT}). 값이 클수록 빨라질 수 있지만 시스템 부하도 함께 증가합니다.`)
      .addText((text) => {
        text.setPlaceholder(String(DEFAULT_SETTINGS.parallelRenderCount));
        text.setValue(String(this.plugin.settings.parallelRenderCount));
        text.onChange(async (value) => {
          this.plugin.settings.parallelRenderCount = normalizeParallelRenderCount(value);
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Save subfolder")
      .setDesc("비워두면 Obsidian 기본 첨부 폴더 규칙을 따릅니다. 값을 입력하면 현재 노트 폴더 기준 `입력폴더/PDF파일명` 하위에 저장합니다.")
      .addText((text) => {
        text.setPlaceholder("예: 98.slide -> 현재노트/98.slide/PDF파일명/");
        text.setValue(this.plugin.settings.saveSubfolder);
        text.onChange(async (value) => {
          this.plugin.settings.saveSubfolder = normalizeFolder(value);
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Filename pattern")
      .setDesc("사용 가능 토큰: {pdfBase}, {page}, {page3}")
      .addText((text) => {
        text.setPlaceholder(DEFAULT_SETTINGS.fileNamePattern);
        text.setValue(this.plugin.settings.fileNamePattern);
        text.onChange(async (value) => {
          this.plugin.settings.fileNamePattern = normalizePattern(value);
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Blank line between images")
      .setDesc("이미지 임베드 사이에 빈 줄을 추가합니다.")
      .addToggle((toggle) => {
        toggle.setValue(this.plugin.settings.insertBlankLineBetweenImages);
        toggle.onChange(async (value) => {
          this.plugin.settings.insertBlankLineBetweenImages = Boolean(value);
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Quick shortcut")
      .setDesc("텍스트 입력 대신 단축키를 직접 눌러 지정합니다.")
      .addButton((button) => {
        button.setButtonText("단축키 캡처").setCta().onClick(() => {
          this.plugin.openHotkeyCaptureDialog(async (capturedSpec) => {
            this.plugin.settings.quickHotkey = capturedSpec;
            await this.plugin.saveSettings();
            new Notice(`단축키 설정: ${formatHotkeyForDisplay(capturedSpec)}`);
            this.display();
          });
        });
      })
      .addExtraButton((button) => {
        button
          .setIcon("cross")
          .setTooltip("단축키 초기화")
          .onClick(async () => {
            this.plugin.settings.quickHotkey = "";
            await this.plugin.saveSettings();
            this.display();
          });
      });

    new Setting(containerEl)
      .setName("Render intent")
      .setDesc("텍스트 누락이 있으면 Auto를 권장합니다. Auto는 display/print 결과를 비교해 더 안정적인 쪽을 선택합니다.")
      .addDropdown((dropdown) => {
        dropdown
          .addOption("auto", "Auto (display -> print 비교)")
          .addOption("display", "Display 우선")
          .addOption("print", "Print 우선");
        dropdown.setValue(this.plugin.settings.renderIntent);
        dropdown.onChange(async (value) => {
          this.plugin.settings.renderIntent = normalizeRenderIntent(value);
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("External render")
      .setDesc("Auto는 Poppler(pdftoppm/pdftocairo)를 우선 사용하고, 실패할 때만 PDF.js로 돌아갑니다. Off는 PDF.js만 사용합니다.")
      .addDropdown((dropdown) => {
        dropdown
          .addOption("auto", "Auto (외부 렌더 우선)")
          .addOption("force", "Force (항상 외부 렌더 우선)")
          .addOption("off", "Off (PDF.js만 사용)");
        dropdown.setValue(this.plugin.settings.externalRenderFallbackMode);
        dropdown.onChange(async (value) => {
          this.plugin.settings.externalRenderFallbackMode = normalizeExternalRenderFallbackMode(value);
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Compatibility render mode")
      .setDesc("글자 일그러짐/중간 아티팩트가 보이면 켜두세요. 처리 시간이 다소 늘어날 수 있습니다.")
      .addToggle((toggle) => {
        toggle.setValue(Boolean(this.plugin.settings.compatibilityRenderMode));
        toggle.onChange(async (value) => {
          this.plugin.settings.compatibilityRenderMode = Boolean(value);
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Debug log")
      .setDesc("콘솔 로그를 출력해 동작 여부를 확인합니다.")
      .addToggle((toggle) => {
        toggle.setValue(Boolean(this.plugin.settings.debugMode));
        toggle.onChange(async (value) => {
          this.plugin.settings.debugMode = Boolean(value);
          await this.plugin.saveSettings();
        });
      });

    containerEl.createEl("p", {
      text: this.plugin.settings.quickHotkey
        ? `현재 단축키: ${formatHotkeyForDisplay(this.plugin.settings.quickHotkey)}`
        : "현재 단축키: 미설정",
      cls: "setting-item-description"
    });

    containerEl.createEl("p", {
      text: "명령 ID: Insert PDF (Choose Pages as Images), Insert PDF (Selected Pages as Images). 설정한 단축키와 리본 버튼은 페이지 입력창을 먼저 엽니다.",
      cls: "setting-item-description"
    });
  }
}

function createSequentialPageNumbers(totalPages) {
  const total = clampNumber(totalPages, 1, 99999, 1);
  return Array.from({ length: total }, (_value, index) => index + 1);
}

function parsePageRangeInput(input, totalPages) {
  const normalized = String(input || "").trim();
  if (!normalized) {
    return createSequentialPageNumbers(totalPages);
  }

  const selectedPages = new Set();
  const segments = normalized
    .split(",")
    .map((segment) => segment.trim())
    .filter(Boolean);

  if (segments.length === 0) {
    throw new Error("페이지 번호를 입력하세요.");
  }

  for (const segment of segments) {
    const singleMatch = segment.match(/^\d+$/);
    if (singleMatch) {
      const pageNumber = Number.parseInt(segment, 10);
      validatePageNumber(pageNumber, totalPages);
      selectedPages.add(pageNumber);
      continue;
    }

    const rangeMatch = segment.match(/^(\d+)\s*-\s*(\d+)$/);
    if (!rangeMatch) {
      throw new Error(`지원하지 않는 형식입니다: ${segment}`);
    }

    const startPage = Number.parseInt(rangeMatch[1], 10);
    const endPage = Number.parseInt(rangeMatch[2], 10);
    validatePageNumber(startPage, totalPages);
    validatePageNumber(endPage, totalPages);
    if (startPage > endPage) {
      throw new Error(`범위 시작이 끝보다 클 수 없습니다: ${segment}`);
    }

    for (let pageNumber = startPage; pageNumber <= endPage; pageNumber += 1) {
      selectedPages.add(pageNumber);
    }
  }

  return [...selectedPages].sort((a, b) => a - b);
}

function validatePageNumber(pageNumber, totalPages) {
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > totalPages) {
    throw new Error(`페이지는 1-${totalPages} 범위여야 합니다: ${pageNumber}`);
  }
}

function summarizePageNumbers(pageNumbers) {
  if (!Array.isArray(pageNumbers) || pageNumbers.length === 0) {
    return "";
  }
  if (pageNumbers.length <= 12) {
    return pageNumbers.join(", ");
  }
  return `${pageNumbers.slice(0, 12).join(", ")} ... (${pageNumbers.length} pages)`;
}

function sanitizeFileName(name) {
  return String(name || "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim() || "untitled";
}

function normalizeFolder(folder) {
  return String(folder || "")
    .trim()
    .replace(/^\/+|\/+$/g, "")
    .replace(/\/{2,}/g, "/");
}

function normalizePattern(pattern) {
  const value = String(pattern || "").trim();
  return value.length > 0 ? value : DEFAULT_SETTINGS.fileNamePattern;
}

function normalizeParallelRenderCount(value) {
  const numeric = Number.parseInt(String(value ?? "").trim(), 10);
  if (!Number.isFinite(numeric)) {
    return DEFAULT_PARALLEL_RENDER_COUNT;
  }

  return Math.min(MAX_PARALLEL_RENDER_COUNT, Math.max(MIN_PARALLEL_RENDER_COUNT, numeric));
}

function reserveUniquePaths(entries, pathExists) {
  const exists = typeof pathExists === "function" ? pathExists : () => false;
  const reserved = new Set();

  return entries.map((entry) => {
    const savePath = makeUniquePath(entry.requestedPath, reserved, exists);
    reserved.add(savePath);
    return Object.assign({}, entry, { savePath });
  });
}

function makeUniquePath(requestedPath, reserved, pathExists) {
  const normalizedPath = String(requestedPath || "").trim();
  if (!normalizedPath) throw new Error("저장 경로가 비어 있습니다.");
  if (!reserved.has(normalizedPath) && !pathExists(normalizedPath)) return normalizedPath;

  const slashIdx = normalizedPath.lastIndexOf("/");
  const dotIdx = normalizedPath.lastIndexOf(".");
  const hasExt = dotIdx > slashIdx;
  const base = hasExt ? normalizedPath.slice(0, dotIdx) : normalizedPath;
  const ext = hasExt ? normalizedPath.slice(dotIdx) : "";

  for (let i = 1; i <= 9999; i += 1) {
    const candidate = `${base} ${i}${ext}`;
    if (!reserved.has(candidate) && !pathExists(candidate)) {
      return candidate;
    }
  }

  throw new Error(`파일명 중복을 해소할 수 없습니다: ${normalizedPath}`);
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const list = Array.isArray(items) ? items : [];
  const limit = Math.max(1, Number.isFinite(concurrency) ? Math.floor(concurrency) : 1);
  const results = new Array(list.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      if (currentIndex >= list.length) return;
      results[currentIndex] = await mapper(list[currentIndex], currentIndex);
    }
  }

  const workerCount = Math.min(limit, list.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

function normalizeRenderIntent(intent) {
  const value = String(intent || "").trim().toLowerCase();
  if (value === "display" || value === "print") return value;
  return "auto";
}

function normalizeExternalRenderFallbackMode(mode) {
  const value = String(mode || "").trim().toLowerCase();
  if (value === "off" || value === "auto" || value === "force") return value;
  return DEFAULT_SETTINGS.externalRenderFallbackMode;
}

function normalizeHotkeyInput(input) {
  return String(input || "")
    .trim()
    .replace(/\s+/g, "");
}

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("PNG Blob 생성 실패"));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

function getCanvasContext2d(canvas) {
  if (!canvas) return null;
  return (
    canvas.getContext("2d", { alpha: false, willReadFrequently: true, desynchronized: false }) ||
    canvas.getContext("2d", { alpha: false }) ||
    canvas.getContext("2d")
  );
}

function paintSolidBackground(context2d, width, height) {
  context2d.save();
  context2d.setTransform(1, 0, 0, 1, 0, 0);
  context2d.fillStyle = "#ffffff";
  context2d.fillRect(0, 0, width, height);
  context2d.restore();
}

function cloneCanvasViaImageData(sourceCanvas) {
  const width = sourceCanvas?.width || 0;
  const height = sourceCanvas?.height || 0;
  if (width <= 0 || height <= 0) return null;

  const sourceContext = getCanvasContext2d(sourceCanvas);
  if (!sourceContext) return null;

  let imageData = null;
  try {
    imageData = sourceContext.getImageData(0, 0, width, height);
  } catch (_error) {
    return null;
  }

  const outputCanvas = document.createElement("canvas");
  outputCanvas.width = width;
  outputCanvas.height = height;
  const outputContext = getCanvasContext2d(outputCanvas);
  if (!outputContext) {
    outputCanvas.width = 0;
    outputCanvas.height = 0;
    return null;
  }
  outputContext.putImageData(imageData, 0, 0);
  return outputCanvas;
}

function resolveRenderIntents(mode) {
  const normalized = normalizeRenderIntent(mode);
  if (normalized === "display") return ["display"];
  if (normalized === "print") return ["print"];
  return ["display", "print"];
}

function chooseBestRenderCandidate(candidates) {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    throw new Error("렌더 후보가 비어 있습니다.");
  }
  if (candidates.length === 1) return candidates[0];

  const sorted = [...candidates].sort((a, b) => {
    if (b.qualityScore !== a.qualityScore) return b.qualityScore - a.qualityScore;
    if (a.intent === "display" && b.intent !== "display") return -1;
    if (b.intent === "display" && a.intent !== "display") return 1;
    return 0;
  });
  return sorted[0];
}

function estimateInkCoverage(sourceCanvas) {
  const width = sourceCanvas?.width || 0;
  const height = sourceCanvas?.height || 0;
  if (width <= 0 || height <= 0) return 0;

  const sampleCanvas = document.createElement("canvas");
  const maxEdge = 256;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  sampleCanvas.width = Math.max(1, Math.round(width * scale));
  sampleCanvas.height = Math.max(1, Math.round(height * scale));

  const sampleContext = getCanvasContext2d(sampleCanvas);
  if (!sampleContext) {
    sampleCanvas.width = 0;
    sampleCanvas.height = 0;
    return 0;
  }

  sampleContext.drawImage(sourceCanvas, 0, 0, sampleCanvas.width, sampleCanvas.height);

  let imageData = null;
  try {
    imageData = sampleContext.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height).data;
  } catch (_error) {
    sampleCanvas.width = 0;
    sampleCanvas.height = 0;
    return 0;
  }

  let inkPixels = 0;
  const totalPixels = sampleCanvas.width * sampleCanvas.height;
  for (let i = 0; i < imageData.length; i += 4) {
    const alpha = imageData[i + 3];
    if (alpha <= 10) continue;
    const r = imageData[i];
    const g = imageData[i + 1];
    const b = imageData[i + 2];
    if (r < 245 || g < 245 || b < 245) {
      inkPixels += 1;
    }
  }

  sampleCanvas.width = 0;
  sampleCanvas.height = 0;
  if (totalPixels <= 0) return 0;
  return inkPixels / totalPixels;
}

function getPdfAnnotationMode(pdfjsLib) {
  const annotationMode = pdfjsLib?.AnnotationMode;
  if (!annotationMode || typeof annotationMode !== "object") return null;
  if (typeof annotationMode.ENABLE_FORMS === "number") return annotationMode.ENABLE_FORMS;
  if (typeof annotationMode.ENABLE === "number") return annotationMode.ENABLE;
  return null;
}

function isLikelyBlankByCoverage(qualityScore) {
  return Number.isFinite(qualityScore) && qualityScore <= BLANK_PAGE_INK_THRESHOLD;
}

function shouldUseExternalRenderFallback(renderResult) {
  if (!renderResult) return false;
  if (isLikelyBlankByCoverage(renderResult.qualityScore)) return true;
  return isLikelyTextDroppedByPdfJs(renderResult.textStats, renderResult.qualityScore);
}

function isLikelyTextDroppedByPdfJs(textStats, qualityScore) {
  if (!textStats || !Number.isFinite(qualityScore)) return false;

  const itemCount = Number(textStats.itemCount) || 0;
  const charCount = Number(textStats.charCount) || 0;
  if (itemCount < 4 || charCount < 40) return false;

  if (charCount >= 700) return qualityScore < 0.018;
  if (charCount >= 350) return qualityScore < 0.012;
  if (charCount >= 160) return qualityScore < 0.008;
  return qualityScore < 0.0045;
}

async function getPageTextStats(page) {
  if (!page || typeof page.getTextContent !== "function") {
    return emptyTextStats();
  }

  try {
    const textContent = await page.getTextContent({ normalizeWhitespace: true });
    return summarizeTextContent(textContent);
  } catch (_error) {
    return emptyTextStats();
  }
}

function summarizeTextContent(textContent) {
  const items = Array.isArray(textContent?.items) ? textContent.items : [];
  let itemCount = 0;
  let charCount = 0;

  for (const item of items) {
    const raw = typeof item?.str === "string" ? item.str : "";
    const normalized = raw.replace(/\s+/g, "").trim();
    if (!normalized) continue;
    itemCount += 1;
    charCount += normalized.length;
  }

  return { itemCount, charCount };
}

function emptyTextStats() {
  return { itemCount: 0, charCount: 0 };
}

function findExecutablePath(binaryName) {
  const candidates = [];
  const pathValue = String(process.env.PATH || "");
  for (const dir of pathValue.split(path.delimiter)) {
    if (!dir) continue;
    candidates.push(path.join(dir, binaryName));
  }
  candidates.push(path.join("/opt/homebrew/bin", binaryName));
  candidates.push(path.join("/usr/local/bin", binaryName));
  candidates.push(path.join("/usr/bin", binaryName));

  for (const candidate of candidates) {
    if (canExecute(candidate)) {
      return candidate;
    }
  }
  return null;
}

function canExecute(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch (_error) {
    return false;
  }
}

function buildExternalRenderArgs(tool, pageNumber, dpi, inputPdfPath, outputBasePath) {
  const page = String(pageNumber);
  const resolution = String(clampNumber(dpi, 72, 600, DEFAULT_SETTINGS.renderDpi));
  if (tool === "pdftocairo") {
    return [
      "-f",
      page,
      "-l",
      page,
      "-singlefile",
      "-r",
      resolution,
      "-png",
      inputPdfPath,
      outputBasePath
    ];
  }

  return [
    "-f",
    page,
    "-l",
    page,
    "-singlefile",
    "-r",
    resolution,
    "-png",
    inputPdfPath,
    outputBasePath
  ];
}

function execFileAsync(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, options || {}, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

async function safeRmDir(dirPath) {
  if (!dirPath) return;
  try {
    await fs.promises.rm(dirPath, { recursive: true, force: true });
  } catch (_error) {
    // Ignore temp dir cleanup errors.
  }
}

function toArrayBuffer(value) {
  if (value instanceof ArrayBuffer) return value;
  if (ArrayBuffer.isView(value)) {
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
  }
  throw new Error("ArrayBuffer 변환 실패");
}

function buildEmbedMarkdown(paths, withBlankLine) {
  if (!paths || paths.length === 0) return "";
  const separator = withBlankLine ? "\n\n" : "\n";
  return `${paths.map((path) => `![[${path}]]`).join(separator)}\n`;
}

function yieldToUI() {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

function getParentFolderPath(filePath) {
  const normalized = String(filePath || "").trim().replace(/^\/+|\/+$/g, "");
  if (!normalized) return "";
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return "";
  return normalized.slice(0, idx);
}

function parseHotkeySpec(rawSpec) {
  const spec = normalizeHotkeyInput(rawSpec);
  if (!spec) return null;

  const parts = spec.split("+").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;

  const modifiers = {
    mod: false,
    ctrl: false,
    meta: false,
    shift: false,
    alt: false
  };

  let key = null;
  for (const rawPart of parts) {
    const part = rawPart.toLowerCase();
    if (part === "mod") {
      modifiers.mod = true;
      continue;
    }
    if (part === "ctrl" || part === "control" || part === "ctl") {
      modifiers.ctrl = true;
      continue;
    }
    if (part === "cmd" || part === "command" || part === "meta") {
      modifiers.meta = true;
      continue;
    }
    if (part === "shift") {
      modifiers.shift = true;
      continue;
    }
    if (part === "alt" || part === "option" || part === "opt") {
      modifiers.alt = true;
      continue;
    }
    key = normalizeKeyToken(rawPart);
  }

  if (!key) return null;
  return { modifiers, key };
}

function normalizeKeyToken(token) {
  const value = String(token || "").trim();
  if (!value) return null;

  const lower = value.toLowerCase();
  if (lower === "space" || lower === "spacebar") return "Space";
  if (lower === "esc") return "Escape";
  if (lower === "return") return "Enter";
  if (lower === "plus") return "+";
  if (value.length === 1) return value.toUpperCase();
  return value;
}

function normalizeEventKey(key) {
  if (!key) return "";
  if (key === " ") return "Space";
  if (key.length === 1) return key.toUpperCase();
  if (key === "Esc") return "Escape";
  return key;
}

function matchesHotkeyEvent(event, hotkeySpec) {
  const isMac = Platform.isMacOS;
  const requiredCtrl = hotkeySpec.modifiers.ctrl || (hotkeySpec.modifiers.mod && !isMac);
  const requiredMeta = hotkeySpec.modifiers.meta || (hotkeySpec.modifiers.mod && isMac);
  const requiredShift = hotkeySpec.modifiers.shift;
  const requiredAlt = hotkeySpec.modifiers.alt;

  if (Boolean(event.ctrlKey) !== requiredCtrl) return false;
  if (Boolean(event.metaKey) !== requiredMeta) return false;
  if (Boolean(event.shiftKey) !== requiredShift) return false;
  if (Boolean(event.altKey) !== requiredAlt) return false;

  return normalizeEventKey(event.key) === hotkeySpec.key;
}

function shouldIgnoreKeyEvent(event) {
  const target = event.target;
  if (!target || !(target instanceof HTMLElement)) return false;

  // Keep shortcut active inside the markdown editor.
  if (target.closest(".cm-editor")) return false;

  const editable = target.isContentEditable || target.closest("[contenteditable]");
  if (editable) return true;

  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return false;
}

function hotkeySpecFromEvent(event) {
  const key = normalizeCaptureKey(event.key);
  if (!key) return null;

  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push("Mod");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  parts.push(key);
  return parts.join("+");
}

function normalizeCaptureKey(rawKey) {
  const key = normalizeEventKey(rawKey);
  if (!key) return null;

  const lower = key.toLowerCase();
  if (lower === "control" || lower === "meta" || lower === "alt" || lower === "shift") return null;
  if (key === "+") return "Plus";
  return key;
}

function formatHotkeyForDisplay(spec) {
  const parts = String(spec || "").split("+").filter(Boolean);
  if (parts.length === 0) return "미설정";

  const isMac = Platform.isMacOS;
  const converted = parts.map((part) => {
    const token = part.toLowerCase();
    if (token === "mod") return isMac ? "Cmd" : "Ctrl";
    if (token === "meta" || token === "cmd" || token === "command") return "Cmd";
    if (token === "control" || token === "ctrl" || token === "ctl") return "Ctrl";
    if (token === "plus") return "+";
    if (token === "alt" || token === "option" || token === "opt") return "Alt";
    if (token === "shift") return "Shift";
    return part.length === 1 ? part.toUpperCase() : part;
  });
  return converted.join("+");
}

module.exports = PdfSlideImageInserterPlugin;
module.exports.__test__ = {
  DEFAULT_PARALLEL_RENDER_COUNT,
  mapWithConcurrency,
  normalizeParallelRenderCount,
  reserveUniquePaths
};
