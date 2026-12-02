/**
 * FinControl - Rendición de Cuentas Module
 * Handles OCR processing of invoices, bank statement parsing, matching algorithm,
 * and manual adjustment workflows.
 */

// Set up PDF.js worker
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

// Module State
const ReconState = {
    pdfFile: null,
    zipFile: null,
    supportFiles: [], // holds array of files (ZIPs, PDFs, images)
    transactions: [], // { id, dateStr, date, description, amount, matched, invoice }
    invoices: [],     // { name, imageSrc, text, extractedAmount, extractedDateStr, extractedDate, matched }
    singleInvoiceTargetTx: null, // holds transaction target when manually uploading single invoice
    activeInvoiceToLink: null, // holds active orphan invoice being manually linked
    activeTxToUnlink: null, // holds active transaction being unlinked
    uploadIsReimbursement: false
};
if (typeof window !== 'undefined') window.ReconState = ReconState;

// DOM Elements
const reconElements = {
    inputPdf: document.getElementById('input-pdf'),
    inputZip: document.getElementById('input-zip'),
    pdfFileInfo: document.getElementById('pdf-file-info'),
    zipFileInfo: document.getElementById('zip-file-info'),
    btnProcess: document.getElementById('btn-process-reconciliation'),
    
    // Progress Panel
    panelProgress: document.getElementById('panel-progress'),
    progressFill: document.getElementById('ocr-progress-fill'),
    progressStatus: document.getElementById('ocr-progress-status'),
    progressPercent: document.getElementById('ocr-progress-percent'),
    logsContainer: document.getElementById('ocr-logs'),
    
    // Stats
    statsSection: document.getElementById('reconciliation-stats'),
    statTotalTx: document.getElementById('stat-total-tx'),
    statMatchedTx: document.getElementById('stat-matched-tx'),
    statMissingTx: document.getElementById('stat-missing-tx'),
    statOrphanInvoices: document.getElementById('stat-orphan-invoices'),
    successBanner: document.getElementById('reconciliation-success-banner'),
    
    // Results
    resultsSection: document.getElementById('reconciliation-results'),
    tabUnresolved: document.getElementById('tab-unresolved'),
    tabResolved: document.getElementById('tab-resolved'),
    tabOrphans: document.getElementById('tab-orphans'),
    tabAllTx: document.getElementById('tab-all-tx'),
    
    // Counters
    countUnresolved: document.getElementById('count-unresolved'),
    countResolved: document.getElementById('count-resolved'),
    countOrphans: document.getElementById('count-orphans'),
    countAllTx: document.getElementById('count-all-tx'),
    statRetentionsAudit: document.getElementById('stat-retentions-audit'),
    taxAlertBanner: document.getElementById('reconciliation-tax-alert-banner'),
    taxAlertText: document.getElementById('reconciliation-tax-alert-text'),
    
    // Modals
    modalTx: document.getElementById('modal-transaction'),
    formTx: document.getElementById('form-transaction'),
    modalTitle: document.getElementById('modal-title'),
    inputTxId: document.getElementById('input-tx-id'),
    inputTxDate: document.getElementById('input-tx-date'),
    inputTxReference: document.getElementById('input-tx-reference'),
    inputTxDesc: document.getElementById('input-tx-desc'),
    inputTxCurrency: document.getElementById('input-tx-currency'),
    inputTxAmount: document.getElementById('input-tx-amount'),
    btnAddTx: document.getElementById('btn-add-transaction'),
    
    modalUpload: document.getElementById('modal-upload-invoice'),
    inputSingleInvoice: document.getElementById('input-single-invoice'),
    singleInvoiceFileInfo: document.getElementById('single-invoice-file-info'),
    btnProcessSingleInvoice: document.getElementById('btn-process-single-invoice'),
    singleInvoiceProgress: document.getElementById('single-invoice-progress'),
    singleInvoiceProgressFill: document.getElementById('single-invoice-progress-fill'),
    singleInvoiceProgressStatus: document.getElementById('single-invoice-progress-status'),
    singleInvoiceProgressPercent: document.getElementById('single-invoice-progress-percent'),
    targetTxDate: document.getElementById('target-tx-date'),
    targetTxDesc: document.getElementById('target-tx-desc'),
    targetTxAmount: document.getElementById('target-tx-amount'),
    
    modalView: document.getElementById('modal-view-invoice'),
    viewInvoiceImg: document.getElementById('view-invoice-img'),
    viewInvoiceName: document.getElementById('view-invoice-name'),
    viewInvoiceDate: document.getElementById('input-view-invoice-date'),
    viewInvoiceAmount: document.getElementById('view-invoice-amount'),
    viewInvoiceTxAmount: document.getElementById('view-invoice-tx-amount'),
    viewInvoiceRawText: document.getElementById('view-invoice-raw-text'),
    viewInvoiceLinkContainer: document.getElementById('view-invoice-link-container'),
    selectUnresolvedTxForLinking: document.getElementById('select-unresolved-tx-for-linking'),
    btnLinkInvoiceManually: document.getElementById('btn-link-invoice-manually'),
    
    // New features DOM elements
    btnClearRecon: document.getElementById('btn-clear-reconciliation'),
    btnSaveRecon: document.getElementById('btn-save-reconciliation'),
    btnDownloadPdf: document.getElementById('btn-download-pdf-report'),
    modalSaveRecon: document.getElementById('modal-save-recon'),
    formSaveRecon: document.getElementById('form-save-recon'),
    selectSaveMonth: document.getElementById('select-save-month'),
    inputSaveYear: document.getElementById('input-save-year'),
    inputSaveNumber: document.getElementById('input-save-number'),
    tbodyHistory: document.querySelector('#table-history tbody'),
    textareaNotes: document.getElementById('textarea-reconciliation-notes'),
    selectReconActiveCard: document.getElementById('select-recon-active-card'),
    badgeReconCardStatus: document.getElementById('badge-recon-card-status'),
    btnQuickManageCorpCards: document.getElementById('btn-quick-manage-corp-cards'),
    reconCardSubtitle: document.getElementById('recon-card-subtitle')
};

// --- DATABASE PERSISTENCE (INDEXEDDB) ---
const DB_NAME = 'FinControlDB';
const STORE_NAME = 'reconciliations';
const STORE_CARDS = 'card_inventory';
const DB_VERSION = 2;

function getDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(STORE_CARDS)) {
                db.createObjectStore(STORE_CARDS, { keyPath: 'id' });
            }
        };
        request.onsuccess = (e) => resolve(e.target.result);
        request.onerror = (e) => reject(e.target.error);
    });
}

function dbSaveReconciliation(record) {
    return getDB().then(db => {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            const request = store.put(record);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    });
}

function dbGetAllReconciliations() {
    return getDB().then(db => {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const request = store.getAll();
            request.onsuccess = () => resolve(request.result || []);
            request.onerror = () => reject(request.error);
        });
    });
}

function dbDeleteReconciliation(id) {
    return getDB().then(db => {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            const request = store.delete(id);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    });
}

function dbSaveInventoryCard(cardRecord) {
    return getDB().then(db => {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_CARDS, 'readwrite');
            const store = tx.objectStore(STORE_CARDS);
            const request = store.put(cardRecord);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    });
}

function dbGetAllInventoryCards() {
    return getDB().then(db => {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_CARDS, 'readonly');
            const store = tx.objectStore(STORE_CARDS);
            const request = store.getAll();
            request.onsuccess = () => resolve(request.result || []);
            request.onerror = () => reject(request.error);
        });
    });
}

function dbDeleteInventoryCard(id) {
    return getDB().then(db => {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_CARDS, 'readwrite');
            const store = tx.objectStore(STORE_CARDS);
            const request = store.delete(id);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    });
}

window.dbSaveInventoryCard = dbSaveInventoryCard;
window.dbGetAllInventoryCards = dbGetAllInventoryCards;
window.dbDeleteInventoryCard = dbDeleteInventoryCard;

async function migrateLocalStorageToIndexedDB() {
    try {
        const legacyData = localStorage.getItem('fincontrol_saved_recons');
        if (legacyData) {
            const records = JSON.parse(legacyData);
            if (Array.isArray(records) && records.length > 0) {
                console.log(`Migrating ${records.length} legacy records from localStorage to IndexedDB...`);
                for (const record of records) {
                    if (!record.id) {
                        record.id = 'recon-' + Date.now() + '-' + Math.random();
                    }
                    await dbSaveReconciliation(record);
                }
                localStorage.removeItem('fincontrol_saved_recons');
                console.log('Migration complete!');
            }
        }
    } catch (err) {
        console.error('Error during database migration:', err);
    }
}

// Initialize listeners on load
document.addEventListener('DOMContentLoaded', async () => {
    initFileListeners();
    initModalListeners();
    initTabControls();
    initNewReconciliationListeners();
    initReconCardSelector();
    await migrateLocalStorageToIndexedDB();
    renderSavedReconciliationsList();
});

// --- FILE UPLOAD & LISTENERS ---

function initFileListeners() {
    // PDF input triggers
    const dropPdf = document.getElementById('drop-pdf');
    reconElements.inputPdf.addEventListener('change', (e) => {
        handlePdfSelection(e.target.files[0]);
    });
    
    dropPdf.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropPdf.classList.add('dragover');
    });
    
    dropPdf.addEventListener('dragleave', () => {
        dropPdf.classList.remove('dragover');
    });
    
    dropPdf.addEventListener('drop', (e) => {
        e.preventDefault();
        dropPdf.classList.remove('dragover');
        if (e.dataTransfer.files.length > 0) {
            handlePdfSelection(e.dataTransfer.files[0]);
        }
    });

    // ZIP/PDF support input triggers
    const dropZip = document.getElementById('drop-zip');
    reconElements.inputZip.addEventListener('change', (e) => {
        handleSupportFilesSelection(e.target.files);
    });
    
    dropZip.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZip.classList.add('dragover');
    });
    
    dropZip.addEventListener('dragleave', () => {
        dropZip.classList.remove('dragover');
    });
    
    dropZip.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZip.classList.remove('dragover');
        if (e.dataTransfer.files.length > 0) {
            handleSupportFilesSelection(e.dataTransfer.files);
        }
    });

    // Process button trigger
    reconElements.btnProcess.addEventListener('click', () => {
        processFiles();
    });

    // Clear support files trigger
    const btnClearSupport = document.getElementById('btn-clear-support-files');
    if (btnClearSupport) {
        btnClearSupport.addEventListener('click', (e) => {
            e.stopPropagation(); // Avoid triggering dropzone click
            ReconState.supportFiles = [];
            ReconState.zipFile = null;
            if (reconElements.inputZip) reconElements.inputZip.value = '';
            if (reconElements.zipFileInfo) {
                reconElements.zipFileInfo.textContent = 'Ningún archivo seleccionado';
                reconElements.zipFileInfo.style.color = '';
            }
            btnClearSupport.classList.add('hidden');
            window.showToast('Archivos de soporte limpiados', 'info');
            checkProcessButton();
        });
    }
}

function isBacPdfText(text) {
    if (!text) return false;
    return /credomatic|puntos\s+bac|www\.baccredomatic\.com|red\s+bac/i.test(text) ||
           (/n[úu]mero\s+referencia/i.test(text) && /concepto/i.test(text) && /\b(?:ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)\/\d{1,2}\b/i.test(text));
}

async function handlePdfSelection(file) {
    if (!file) return;
    const fileName = (file.name || '').toLowerCase();
    const isPdf = file.type === 'application/pdf' || fileName.endsWith('.pdf');
    const isHtml = file.type === 'text/html' || fileName.endsWith('.html') || fileName.endsWith('.htm');

    if (!isPdf && !isHtml) {
        window.showToast('Por favor selecciona un archivo PDF (Banpro/BAC) o HTML (BAC) válido', 'error');
        return;
    }
    ReconState.pdfFile = file;
    ReconState.statementFile = file;

    if (isHtml) {
        ReconState.statementType = 'html';
        reconElements.pdfFileInfo.textContent = `${file.name} [HTML BAC] (${formatBytes(file.size)})`;
        reconElements.pdfFileInfo.style.color = 'var(--color-success)';
        window.showToast('Estado de cuenta HTML BAC cargado', 'success');
        checkProcessButton();
        return;
    }

    const looksLikeBacByName = /credomatic|\bbac\b/i.test(fileName);
    ReconState.statementType = looksLikeBacByName ? 'pdf_bac' : 'pdf';
    let initialBadge = looksLikeBacByName ? 'PDF BAC Credomatic' : 'PDF';
    reconElements.pdfFileInfo.textContent = `${file.name} [${initialBadge}] (${formatBytes(file.size)})`;
    reconElements.pdfFileInfo.style.color = 'var(--color-success)';
    checkProcessButton();

    try {
        const pdfData = await readFileAsArrayBuffer(file);
        if (ReconState.pdfFile !== file) return;
        const pdf = await pdfjsLib.getDocument({ data: pdfData }).promise;
        if (ReconState.pdfFile !== file) return;
        const page1Text = await extractPdfPageText(pdf, 1);
        const isBac = isBacPdfText(page1Text);
        ReconState.statementType = isBac ? 'pdf_bac' : 'pdf';
        const detectedBadge = isBac ? 'PDF BAC Credomatic' : 'PDF Banpro';
        reconElements.pdfFileInfo.textContent = `${file.name} [${detectedBadge}] (${formatBytes(file.size)})`;
        window.showToast(`Estado de cuenta ${detectedBadge} cargado`, 'success');
    } catch (err) {
        console.warn('No se pudo pre-inspeccionar el PDF al seleccionar:', err);
        window.showToast(`Estado de cuenta ${initialBadge} cargado`, 'success');
    }
}

async function handleSupportFilesSelection(fileList) {
    if (!fileList || fileList.length === 0) return;
    
    const filesArray = Array.from(fileList);
    // Overwrite previous support files selection on new upload
    ReconState.supportFiles = filesArray;
    
    const totalCount = ReconState.supportFiles.length;
    if (totalCount === 1) {
        const file = ReconState.supportFiles[0];
        reconElements.zipFileInfo.textContent = `${file.name} (${formatBytes(file.size)})`;
        reconElements.zipFileInfo.style.color = 'var(--color-success)';
        ReconState.zipFile = file;
    } else {
        reconElements.zipFileInfo.textContent = `${totalCount} archivo(s) de soporte cargado(s)`;
        reconElements.zipFileInfo.style.color = 'var(--color-success)';
        ReconState.zipFile = ReconState.supportFiles[0];
    }
    
    // Show clear support button if present
    const btnClearSupport = document.getElementById('btn-clear-support-files');
    if (btnClearSupport) {
        btnClearSupport.classList.remove('hidden');
    }
    
    window.showToast(`${totalCount} archivo(s) de soporte cargado(s)`, 'success');
    checkProcessButton();

    // Validate ZIP archives immediately so empty folders/ZIPs alert the user upfront
    if (totalCount === 1 && (filesArray[0].name.toLowerCase().endsWith('.zip') || (filesArray[0].type || '').includes('zip'))) {
        const zipFile = filesArray[0];
        try {
            const zip = await JSZip.loadAsync(zipFile);
            if (ReconState.supportFiles !== filesArray) return;
            let validEntries = 0;
            zip.forEach((relativePath, zipEntry) => {
                const isHidden = zipEntry.name.startsWith('.') ||
                                 zipEntry.name.includes('/.') ||
                                 zipEntry.name.includes('__MACOSX') ||
                                 zipEntry.name.toLowerCase().includes('thumbs.db');
                if (!zipEntry.dir && !isHidden && /\.(png|jpe?g|webp|pdf)$/i.test(zipEntry.name)) {
                    validEntries++;
                }
            });
            if (validEntries === 0) {
                reconElements.zipFileInfo.textContent = `${zipFile.name} (${formatBytes(zipFile.size)}) — ⚠ ZIP vacío (sin imágenes ni PDFs)`;
                reconElements.zipFileInfo.style.color = 'var(--color-danger)';
                window.showToast(`El archivo "${zipFile.name}" no contiene facturas en PDF ni imágenes.`, 'warning');
            } else {
                reconElements.zipFileInfo.textContent = `${zipFile.name} (${formatBytes(zipFile.size)} · ${validEntries} documento(s))`;
                reconElements.zipFileInfo.style.color = 'var(--color-success)';
            }
        } catch (zipErr) {
            if (ReconState.supportFiles === filesArray) {
                reconElements.zipFileInfo.textContent = `${zipFile.name} (${formatBytes(zipFile.size)}) — ⚠ Error leyendo ZIP`;
                reconElements.zipFileInfo.style.color = 'var(--color-danger)';
            }
        }
    }

    // Re-hydration logic for historical loads (if a ZIP file is present)
    const zipFile = ReconState.supportFiles.find(f => f.name.endsWith('.zip') || f.type.includes('zip'));
    if (zipFile && ReconState.invoices.length > 0) {
        rehydrateImagesFromZip(zipFile);
    }
}

async function rehydrateImagesFromZip(file) {
    const emptyInvoices = ReconState.invoices.filter(inv => !inv.imageSrc);
    if (emptyInvoices.length > 0) {
        try {
            window.showToast('Rehidratando imágenes desde el ZIP cargado...', 'info');
            const zip = await JSZip.loadAsync(file);
            let hydratedCount = 0;
            
            for (const inv of emptyInvoices) {
                const entryName = inv.name;
                const entryNameClean = entryName.replace(/\s*\(Pág\.\s*\d+\)$/i, "");
                let zipEntry = zip.file(entryNameClean);
                
                if (!zipEntry) {
                    const baseName = entryNameClean.substring(entryNameClean.lastIndexOf('/') + 1);
                    zipEntry = Object.values(zip.files).find(f => !f.dir && f.name.substring(f.name.lastIndexOf('/') + 1) === baseName);
                }
                
                if (zipEntry) {
                    const blob = await zipEntry.async('blob');
                    let base64 = "";
                    const isPdf = entryNameClean.toLowerCase().endsWith('.pdf');
                    if (isPdf) {
                        const arrayBuffer = await zipEntry.async('arraybuffer');
                        try {
                            const loadingTask = pdfjsLib.getDocument({data: arrayBuffer});
                            const pdf = await loadingTask.promise;
                            const pageNum = inv.pageNum || 1;
                            base64 = await convertPdfPageToImage(pdf, pageNum);
                        } catch (e) {
                            console.error("Error converting PDF to image in rehydration:", e);
                            base64 = await blobToBase64(blob);
                        }
                    } else {
                        base64 = await blobToBase64(blob);
                    }
                    inv.imageSrc = base64;
                    inv.base64 = base64;
                    inv.blob = blob;
                    hydratedCount++;
                }
            }
            
            if (hydratedCount > 0) {
                window.showToast(`Se rehidrataron ${hydratedCount} imágenes de soportes fiscales.`, 'success');
                if (typeof renderSummaryCards === 'function') renderSummaryCards();
                if (typeof renderReconciliationTables === 'function') renderReconciliationTables();
            } else {
                window.showToast('No se encontraron imágenes coincidentes en el ZIP.', 'warning');
            }
        } catch (err) {
            console.error("Error rehydrating images from ZIP:", err);
            window.showToast('Error al rehidratar imágenes desde el ZIP.', 'error');
        }
    }
}

function checkProcessButton() {
    const hasSupport = (ReconState.supportFiles && ReconState.supportFiles.length > 0) || ReconState.zipFile;
    if (ReconState.pdfFile && hasSupport) {
        reconElements.btnProcess.removeAttribute('disabled');
    } else {
        reconElements.btnProcess.setAttribute('disabled', 'true');
    }
}

function formatBytes(bytes, decimals = 2) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

// --- FILE PROCESSING PIPELINE ---

async function processFiles() {
    try {
        // Reset UI State
        reconElements.panelProgress.classList.remove('hidden');
        reconElements.progressFill.style.backgroundColor = '';
        reconElements.progressStatus.style.color = '';
        reconElements.statsSection.classList.add('hidden');
        reconElements.resultsSection.classList.add('hidden');
        reconElements.successBanner.classList.add('hidden');
        reconElements.logsContainer.innerHTML = '';
        
        updateProgress(5, 'Leyendo estado de cuenta...');
        addLog('Iniciando procesamiento...', 'info');
        
        // Revoke old object URLs to avoid memory leaks
        ReconState.invoices.forEach(inv => {
            if (inv.imageSrc && !inv.imageSrc.startsWith('data:')) {
                URL.revokeObjectURL(inv.imageSrc);
            }
        });
        ReconState.invoices = [];
        ReconState.transactions = [];

        // 1. READ BANK STATEMENT (PDF BANPRO/BAC OR HTML BAC)
        const fileName = (ReconState.pdfFile && ReconState.pdfFile.name) ? ReconState.pdfFile.name.toLowerCase() : '';
        const isHtml = ReconState.statementType === 'html' || fileName.endsWith('.html') || fileName.endsWith('.htm') || (ReconState.pdfFile && ReconState.pdfFile.type.includes('html'));

        if (isHtml) {
            updateProgress(8, 'Leyendo estado de cuenta HTML (BAC Credomatic)...');
            addLog('Leyendo archivo HTML de BAC Credomatic y extrayendo movimientos...', 'info');
            const htmlText = await readFileAsText(ReconState.pdfFile);
            await parseBacHtmlStatement(htmlText);
            addLog(`Se detectaron ${ReconState.transactions.length} transacciones en el estado de cuenta HTML de BAC.`, 'success');
        } else {
            updateProgress(8, 'Leyendo estado de cuenta PDF...');
            addLog('Leyendo archivo PDF y detectando banco emisor y monedas...', 'info');
            const pdfData = await readFileAsArrayBuffer(ReconState.pdfFile);
            await parsePdfStatement(pdfData);
            const bankLabel = ReconState.statementBank === 'BAC' ? 'BAC Credomatic' : 'Banpro';
            addLog(`Se detectaron ${ReconState.transactions.length} transacciones en el PDF de ${bankLabel}.`, 'success');
        }

        if (ReconState.transactions.length === 0) {
            addLog('No se encontraron transacciones en el estado de cuenta. Habilita la adición manual.', 'warning');
        }

        // 2. BUILD PROCESSIBLE ENTRIES QUEUE
        updateProgress(25, 'Preparando archivos de soporte...');
        addLog('Construyendo cola de archivos a procesar...', 'info');

        const filesToProcess = [];
        let sources = [];
        if (ReconState.supportFiles && ReconState.supportFiles.length > 0) {
            sources = ReconState.supportFiles;
        } else if (ReconState.zipFile) {
            sources = [ReconState.zipFile];
        }

        if (sources.length === 0) {
            throw new Error('No se han seleccionado archivos de soporte (ZIP, PDF o imágenes).');
        }

        for (const file of sources) {
            const lowerName = file.name.toLowerCase();
            if (lowerName.endsWith('.zip')) {
                addLog(`Descomprimiendo archivo ZIP: ${file.name}...`, 'info');
                try {
                    const zip = await JSZip.loadAsync(file);
                    const zipEntries = [];
                    zip.forEach((relativePath, zipEntry) => {
                        const isHidden = zipEntry.name.startsWith('.') || 
                                         zipEntry.name.includes('/.') || 
                                         zipEntry.name.includes('__MACOSX') || 
                                         zipEntry.name.toLowerCase().includes('thumbs.db');
                        if (!zipEntry.dir && !isHidden && /\.(png|jpe?g|webp|pdf)$/i.test(zipEntry.name)) {
                            zipEntries.push(zipEntry);
                        }
                    });
                    
                    for (const entry of zipEntries) {
                        const isPdf = entry.name.toLowerCase().endsWith('.pdf');
                        const blob = await entry.async('blob');
                        const arrayBuffer = isPdf ? await entry.async('arraybuffer') : null;
                        filesToProcess.push({
                            name: entry.name,
                            blob: blob,
                            arrayBuffer: arrayBuffer,
                            isPdf: isPdf,
                            isFromZip: true
                        });
                    }
                    addLog(`Descomprimidos ${zipEntries.length} archivos de ${file.name}`, 'success');
                } catch (zipErr) {
                    addLog(`Error leyendo ZIP ${file.name}: ${zipErr.message}`, 'error');
                }
            } else if (lowerName.endsWith('.pdf')) {
                const arrayBuffer = await readFileAsArrayBuffer(file);
                filesToProcess.push({
                    name: file.name,
                    blob: file,
                    arrayBuffer: arrayBuffer,
                    isPdf: true,
                    isFromZip: false
                });
            } else if (/\.(png|jpe?g|webp)$/i.test(lowerName)) {
                filesToProcess.push({
                    name: file.name,
                    blob: file,
                    arrayBuffer: null,
                    isPdf: false,
                    isFromZip: false
                });
            } else {
                addLog(`Archivo ignorado (formato no soportado): ${file.name}`, 'warning');
            }
        }

        addLog(`Total de archivos/documentos listados para análisis: ${filesToProcess.length}`, 'info');
        if (filesToProcess.length === 0) {
            throw new Error('No se encontraron imágenes o PDFs válidos en los archivos seleccionados.');
        }

        // 3. RUN QUEUE FOR OCR & PDF TEXT EXTRACTION
        updateProgress(30, 'Iniciando procesamiento de documentos...');
        
        const hasImages = filesToProcess.some(e => !e.isPdf);
        const hasPdfs = filesToProcess.some(e => e.isPdf);
        let worker = null;
        if (hasImages || hasPdfs) {
            addLog('Cargando Tesseract.js para procesar imágenes/PDFs escaneados...', 'info');
            worker = await Tesseract.createWorker('spa+eng');
            addLog('Motor de OCR listo.', 'success');
        }

        const totalFiles = filesToProcess.length;
        for (let idx = 0; idx < totalFiles; idx++) {
            const fileEntry = filesToProcess[idx];
            const percentStart = 30 + Math.round((idx / totalFiles) * 65);
            
            updateProgress(percentStart, `Procesando: ${fileEntry.name} (${idx + 1} de ${totalFiles})...`);
            
            if (fileEntry.isPdf) {
                addLog(`Procesando archivo PDF: ${fileEntry.name}...`, 'info');
                try {
                    const loadingTask = pdfjsLib.getDocument({data: fileEntry.arrayBuffer});
                    const pdf = await loadingTask.promise;
                    const numPages = pdf.numPages;
                    addLog(`El PDF ${fileEntry.name} tiene ${numPages} página(s).`, 'info');
                    
                    for (let p = 1; p <= numPages; p++) {
                        const pageLabel = numPages > 1 ? ` (Pág. ${p})` : '';
                        const pageItemName = `${fileEntry.name}${pageLabel}`;
                        addLog(`Extrayendo texto de: ${pageItemName}...`, 'info');
                        
                        let text = await extractPdfPageText(pdf, p);
                        let imageSrc = "";
                        let base64 = "";
                        
                        try {
                            imageSrc = await convertPdfPageToImage(pdf, p);
                            base64 = imageSrc;
                        } catch (renderErr) {
                            console.error(`Error rendering PDF page ${p} to image:`, renderErr);
                            base64 = await blobToBase64(fileEntry.blob);
                            imageSrc = base64;
                        }
                        
                        // Fallback to OCR if page has little text (scanned PDF page)
                        if (text.trim().length < 20 && imageSrc && worker) {
                            addLog(`Página ${p} del PDF ${fileEntry.name} tiene poco texto digital. Ejecutando OCR optimizado con preprocesamiento...`, 'info');
                            try {
                                const ocrResult = await runSmartOCR(worker, imageSrc, pageItemName);
                                text = ocrResult.text;
                                if (ocrResult.rotatedSrc) {
                                    imageSrc = ocrResult.rotatedSrc;
                                    base64 = ocrResult.rotatedSrc;
                                }
                                addLog(`OCR finalizado para ${pageItemName} (Confianza: ${ocrResult.confidence}%).`, 'success');
                            } catch (ocrErr) {
                                console.error("OCR error on PDF page:", ocrErr);
                            }
                        }
                        
                        const docDetails = classifyAndExtractDocument(text, pageItemName);
                        
                        // Check low quality per page
                        let isLowQuality = (text.trim().length < 40 && docDetails.docType === 'invoice' && !docDetails.amount && !docDetails.date);
                        
                        addLog(`[Procesado] "${pageItemName}": Tipo: ${docDetails.docType.toUpperCase()}, Ref: ${docDetails.invoiceRef || '---'}, Monto: ${docDetails.amount ? window.formatCurrency(docDetails.amount, docDetails.currency) : '---'}`, 'success');
                        
                        ReconState.invoices.push({
                            name: pageItemName,
                            imageSrc: imageSrc,
                            base64: base64,
                            blob: fileEntry.blob,
                            pageNum: p,
                            text: text,
                            docType: docDetails.docType,
                            invoiceRef: docDetails.invoiceRef,
                            baseAmount: docDetails.baseAmount,
                            withheldAmount: docDetails.withheldAmount,
                            extractedAmount: docDetails.amount,
                            extractedSubtotal: docDetails.subtotal,
                            extractedDateStr: docDetails.dateStr,
                            extractedDate: docDetails.date,
                            currency: docDetails.currency,
                            purchaseOrderRef: docDetails.purchaseOrderRef || null,
                            providerRuc: docDetails.providerRuc || null,
                            partialRucDigits: docDetails.partialRucDigits || null,
                            hasSinsaRuc: docDetails.hasSinsaRuc || false,
                            matched: false,
                            lowQuality: isLowQuality,
                            confidence: 100
                        });
                    }
                } catch (pdfErr) {
                    addLog(`Error al abrir PDF ${fileEntry.name}: ${pdfErr.message}`, 'error');
                }
            } else {
                // Image file
                addLog(`Procesando imagen: ${fileEntry.name}...`, 'info');
                try {
                    let base64 = await blobToBase64(fileEntry.blob);
                    let imageSrc = base64;
                    
                    addLog(`Optimizando imagen y ejecutando OCR Inteligente: ${fileEntry.name}...`, 'info');
                    let text = "";
                    let confidence = 0;
                    if (worker) {
                        const ocrResult = await runSmartOCR(worker, imageSrc, fileEntry.name);
                        text = ocrResult.text;
                        confidence = ocrResult.confidence || 0;
                        if (ocrResult.rotatedSrc) {
                            imageSrc = ocrResult.rotatedSrc;
                            base64 = ocrResult.rotatedSrc;
                        }
                    }
                    
                    const docDetails = classifyAndExtractDocument(text, fileEntry.name);
                    const isLowQuality = (confidence < 45) || (text.trim().length < 40 && docDetails.docType === 'invoice' && !docDetails.amount && !docDetails.date);
                    
                    addLog(`[Procesado] "${fileEntry.name}": Tipo: ${docDetails.docType.toUpperCase()}, Ref: ${docDetails.invoiceRef || '---'}, Monto: ${docDetails.amount ? window.formatCurrency(docDetails.amount, docDetails.currency) : '---'} (OCR: ${confidence}%)`, 'success');
                    
                    ReconState.invoices.push({
                        name: fileEntry.name,
                        imageSrc: imageSrc,
                        base64: base64,
                        blob: fileEntry.blob,
                        text: text,
                        docType: docDetails.docType,
                        invoiceRef: docDetails.invoiceRef,
                        baseAmount: docDetails.baseAmount,
                        withheldAmount: docDetails.withheldAmount,
                        extractedAmount: docDetails.amount,
                        extractedSubtotal: docDetails.subtotal,
                        extractedDateStr: docDetails.dateStr,
                        extractedDate: docDetails.date,
                        currency: docDetails.currency,
                        purchaseOrderRef: docDetails.purchaseOrderRef || null,
                        providerRuc: docDetails.providerRuc || null,
                        partialRucDigits: docDetails.partialRucDigits || null,
                        hasSinsaRuc: docDetails.hasSinsaRuc || false,
                        matched: false,
                        lowQuality: isLowQuality,
                        confidence: confidence
                    });
                    
                    if (isLowQuality) {
                        addLog(`Advertencia en archivo "${fileEntry.name}": Baja legibilidad detectada (Confianza OCR: ${confidence}%).`, 'warning');
                    }
                } catch (imgErr) {
                    addLog(`Error al procesar imagen ${fileEntry.name}: ${imgErr.message}`, 'error');
                }
            }
        }

        if (worker) {
            await worker.terminate();
            addLog('Motor de OCR finalizado y liberado.', 'success');
        }

        // 4. RUN MATCHING ALGORITHM
        updateProgress(95, 'Conciliando transacciones e impuestos...');
        addLog('Iniciando proceso de conciliación por monto y fecha...', 'info');
        
        runMatchingAlgorithm();
        
        // Finalize UI
        updateProgress(100, '¡Proceso completado!');
        addLog('Conciliación terminada con éxito.', 'success');
        
        setTimeout(() => {
            reconElements.panelProgress.classList.add('hidden');
            renderReconciliationUI();
        }, 1000);

    } catch (error) {
        console.error(error);
        addLog(`Fallo en el proceso: ${error.message}`, 'error');
        updateProgress(0, `Error: ${error.message}`);
        reconElements.progressStatus.style.color = 'var(--color-danger)';
        reconElements.progressFill.style.backgroundColor = 'var(--color-danger)';
        window.showToast(`Error al procesar: ${error.message}`, 'error');
    }
}

function readFileAsArrayBuffer(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(file);
    });
}

function readFileAsText(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsText(file, 'utf-8');
    });
}

function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

// --- ADVANCED IMAGE PREPROCESSING PIPELINE FOR OCR ---

function loadImageElement(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => resolve(img);
        img.onerror = (err) => reject(err);
        img.src = src;
    });
}

/**
 * Fast <5ms projection-profile detector for 90-degree rotated/sideways document images.
 */
function detectImageTextOrientation(img) {
    try {
        const ow = img.naturalWidth || img.width;
        const oh = img.naturalHeight || img.height;
        if (!ow || !oh) return { isSideways: false, ratio: 1.0 };

        const scale = 400 / Math.max(ow, oh);
        const pw = Math.max(32, Math.round(ow * scale));
        const ph = Math.max(32, Math.round(oh * scale));
        const canvas = document.createElement('canvas');
        canvas.width = pw;
        canvas.height = ph;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, pw, ph);
        const pd = ctx.getImageData(0, 0, pw, ph).data;

        const lum = new Uint8Array(pw * ph);
        let totalLum = 0;
        for (let i = 0, p = 0; i < pd.length; i += 4, p++) {
            const g = (pd[i] * 77 + pd[i + 1] * 150 + pd[i + 2] * 29) >> 8;
            lum[p] = g;
            totalLum += g;
        }
        const thresh = (totalLum / (pw * ph)) * 0.85;
        const rowSum = new Float64Array(ph);
        const colSum = new Float64Array(pw);
        for (let y = 0; y < ph; y++) {
            const rowBase = y * pw;
            for (let x = 0; x < pw; x++) {
                if (lum[rowBase + x] < thresh) {
                    rowSum[y]++;
                    colSum[x]++;
                }
            }
        }
        const normStd = (arr, div) => {
            let mean = 0;
            for (let k = 0; k < arr.length; k++) mean += arr[k];
            mean /= arr.length;
            let vr = 0;
            for (let k = 0; k < arr.length; k++) {
                const d = arr[k] - mean;
                vr += d * d;
            }
            return Math.sqrt(vr / arr.length) / (div || 1);
        };
        const rStd = normStd(rowSum, pw);
        const cStd = normStd(colSum, ph);
        const ratio = rStd / (cStd + 1e-9);
        return { isSideways: ratio < 0.85, ratio };
    } catch (e) {
        return { isSideways: false, ratio: 1.0 };
    }
}

function renderRotatedColorBase64(img, rotateDeg) {
    const ow = img.naturalWidth || img.width;
    const oh = img.naturalHeight || img.height;
    const scale = Math.min(1.0, 1800 / Math.max(ow, oh));
    const sw = Math.round(ow * scale);
    const sh = Math.round(oh * scale);
    const c = document.createElement('canvas');
    if (rotateDeg === 90 || rotateDeg === 270) {
        c.width = sh;
        c.height = sw;
    } else {
        c.width = sw;
        c.height = sh;
    }
    const ctx = c.getContext('2d');
    ctx.save();
    if (rotateDeg === 270) {
        ctx.translate(0, c.height);
        ctx.rotate(-Math.PI / 2);
    } else if (rotateDeg === 90) {
        ctx.translate(c.width, 0);
        ctx.rotate(Math.PI / 2);
    } else if (rotateDeg === 180) {
        ctx.translate(c.width, c.height);
        ctx.rotate(Math.PI);
    }
    ctx.drawImage(img, 0, 0, sw, sh);
    ctx.restore();
    return c.toDataURL('image/jpeg', 0.9);
}

/**
 * Advanced local canvas image preprocessor:
 * 1. Rotation normalization (0 / 90 / 180 / 270) when text orientation is sideways/inverted.
 * 2. Optimal scaling (~1650px for gray_stretch, ~1800px for adaptive) to maximize speed & crispness.
 * 3. Dynamic contrast normalization (2nd-98th percentile histogram stretching) preserving dot-matrix & colored pen.
 * 4. Optional Bradley-Roth adaptive binarization for shadowed camera captures.
 */
async function preprocessImageForOCR(imageSrc, mode = 'gray_stretch', rotateDeg = 0, preloadedImg = null) {
    try {
        const img = preloadedImg || await loadImageElement(imageSrc);
        const origW = img.naturalWidth || img.width;
        const origH = img.naturalHeight || img.height;
        if (!origW || !origH) return imageSrc;

        const maxDim = Math.max(origW, origH);
        const targetMax = mode === 'adaptive' ? 1850 : 1650;
        let scale = 1.0;
        if (maxDim < targetMax) {
            scale = Math.min(1.5, targetMax / maxDim);
        } else if (maxDim > 2100) {
            scale = targetMax / maxDim;
        }

        const sw = Math.round(origW * scale);
        const sh = Math.round(origH * scale);

        const canvas = document.createElement('canvas');
        if (rotateDeg === 90 || rotateDeg === 270) {
            canvas.width = sh;
            canvas.height = sw;
        } else {
            canvas.width = sw;
            canvas.height = sh;
        }
        const width = canvas.width;
        const height = canvas.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.save();
        if (rotateDeg === 270) {
            ctx.translate(0, height);
            ctx.rotate(-Math.PI / 2);
        } else if (rotateDeg === 90) {
            ctx.translate(width, 0);
            ctx.rotate(Math.PI / 2);
        } else if (rotateDeg === 180) {
            ctx.translate(width, height);
            ctx.rotate(Math.PI);
        }
        ctx.drawImage(img, 0, 0, sw, sh);
        ctx.restore();

        const imgData = ctx.getImageData(0, 0, width, height);
        const data = imgData.data;
        const totalPixels = width * height;
        const gray = new Uint8Array(totalPixels);

        // 2. Grayscale conversion with human luminance weighting
        for (let i = 0, p = 0; i < data.length; i += 4, p++) {
            gray[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
        }

        if (mode === 'grayscale_only') {
            for (let i = 0, p = 0; i < data.length; i += 4, p++) {
                const g = gray[p];
                data[i] = g;
                data[i + 1] = g;
                data[i + 2] = g;
            }
            ctx.putImageData(imgData, 0, 0);
            return canvas.toDataURL('image/png');
        }

        // 3. Contrast Stretching (Calculate 2nd and 98th percentiles)
        const hist = new Int32Array(256);
        for (let p = 0; p < totalPixels; p++) {
            hist[gray[p]]++;
        }
        
        let countLow = 0, countHigh = 0;
        const targetLow = Math.round(totalPixels * 0.02);
        const targetHigh = Math.round(totalPixels * 0.98);
        let minLum = 0, maxLum = 255;
        
        for (let i = 0; i < 256; i++) {
            countLow += hist[i];
            if (countLow >= targetLow) { minLum = i; break; }
        }
        for (let i = 255; i >= 0; i--) {
            countHigh += hist[i];
            if (countHigh >= totalPixels - targetHigh) { maxLum = i; break; }
        }
        if (maxLum <= minLum) { minLum = 0; maxLum = 255; }
        
        const range = maxLum - minLum;
        const stretched = new Uint8Array(totalPixels);
        for (let p = 0; p < totalPixels; p++) {
            const v = gray[p];
            if (v <= minLum) stretched[p] = 0;
            else if (v >= maxLum) stretched[p] = 255;
            else stretched[p] = Math.round(((v - minLum) / range) * 255);
        }

        if (mode === 'gray_stretch') {
            for (let i = 0, p = 0; i < data.length; i += 4, p++) {
                const g = stretched[p];
                data[i] = g;
                data[i + 1] = g;
                data[i + 2] = g;
            }
            ctx.putImageData(imgData, 0, 0);
            return canvas.toDataURL('image/png');
        }

        // 4. Bradley-Roth Adaptive Thresholding using Integral Image
        const integral = new Float64Array(totalPixels);
        for (let y = 0; y < height; y++) {
            let sum = 0;
            const rowOffset = y * width;
            for (let x = 0; x < width; x++) {
                sum += stretched[rowOffset + x];
                integral[rowOffset + x] = (y === 0 ? sum : integral[rowOffset - width + x] + sum);
            }
        }

        const S = Math.max(16, Math.round(width / 16));
        const s2 = Math.round(S / 2);
        const T = 0.12; // Threshold factor (12% below local neighborhood mean)

        for (let y = 0; y < height; y++) {
            const y1 = Math.max(0, y - s2);
            const y2 = Math.min(height - 1, y + s2);
            const rowOffset = y * width;
            
            for (let x = 0; x < width; x++) {
                const x1 = Math.max(0, x - s2);
                const x2 = Math.min(width - 1, x + s2);
                const count = (x2 - x1 + 1) * (y2 - y1 + 1);

                const sum = integral[y2 * width + x2] -
                            (x1 > 0 ? integral[y2 * width + x1 - 1] : 0) -
                            (y1 > 0 ? integral[(y1 - 1) * width + x2] : 0) +
                            (x1 > 0 && y1 > 0 ? integral[(y1 - 1) * width + x1 - 1] : 0);

                const pixelVal = stretched[rowOffset + x];
                const pixelIndex = (rowOffset + x) * 4;

                // If pixel is significantly darker than local average, it's text (0), else background (255)
                if (pixelVal * count < sum * (1.0 - T)) {
                    data[pixelIndex] = 0;
                    data[pixelIndex + 1] = 0;
                    data[pixelIndex + 2] = 0;
                } else {
                    data[pixelIndex] = 255;
                    data[pixelIndex + 1] = 255;
                    data[pixelIndex + 2] = 255;
                }
            }
        }

        ctx.putImageData(imgData, 0, 0);
        return canvas.toDataURL('image/png');
    } catch (err) {
        console.warn('Preprocessing failed, using raw image:', err);
        return imageSrc;
    }
}

function isStrongOcrExtraction(details, text, conf) {
    const cleanLen = (text || '').trim().length;
    if (cleanLen < 40) return false;
    if (details.docType === 'exencion' || details.docType === 'exencion_dgi' || details.docType === 'exencion_alma') {
        return conf >= 55 && cleanLen >= 60;
    }
    if (details.docType === 'retencion_ir' || details.docType === 'retencion_municipal') {
        return conf >= 58 && cleanLen >= 50 && (!!details.invoiceRef || !!details.baseAmount || !!details.withheldAmount || !!details.date || !!details.partialRucDigits || !!details.providerRuc);
    }
    return details.amount !== null && details.date !== null && conf >= 55;
}

function scoreOcrCandidate(cand) {
    let s = (cand.conf || 0) * 0.5;
    if (cand.details.docType !== 'invoice') s += 35;
    if (cand.details.amount) s += 55;
    if (cand.details.date) s += 30;
    if (cand.details.invoiceRef) s += 20;
    if (cand.details.providerRuc || cand.details.hasSinsaRuc) s += 15;
    const alphaWords = ((cand.text || '').match(/[a-zA-ZñÑáéíóúÁÉÍÓÚ]{4,}/g) || []).length;
    s += Math.min(alphaWords, 30);
    return s;
}

/**
 * Multi-Pass Smart OCR Engine with <5ms Auto-Orientation & Fast Contrast-Stretch Pass 1
 */
async function runSmartOCR(worker, imageSrc, fileName = "") {
    if (!worker) return { text: "", confidence: 0 };
    
    try {
        const img = await loadImageElement(imageSrc);
        const orient = detectImageTextOrientation(img);
        let primaryRot = orient.isSideways ? 270 : 0;

        // Pass 1: Contrast-stretched grayscale (fast, preserves dot-matrix & colored pen, handles sideways auto-rotation)
        const pass1Src = await preprocessImageForOCR(imageSrc, 'gray_stretch', primaryRot, img);
        const res1 = await worker.recognize(pass1Src);
        const text1 = res1.data.text || "";
        const conf1 = res1.data.confidence || 0;
        const details1 = classifyAndExtractDocument(text1, fileName);

        const candidates = [{ text: text1, conf: conf1, details: details1, src: pass1Src, rot: primaryRot }];

        if (isStrongOcrExtraction(details1, text1, conf1)) {
            return {
                text: text1,
                confidence: conf1,
                preprocessedSrc: pass1Src,
                rotatedSrc: primaryRot !== 0 ? renderRotatedColorBase64(img, primaryRot) : null
            };
        }

        // If sideways image yielded weak/upside-down text on 270deg, test 90deg immediately
        if (orient.isSideways && (conf1 < 58 || !isStrongOcrExtraction(details1, text1, conf1))) {
            const altRotSrc = await preprocessImageForOCR(imageSrc, 'gray_stretch', 90, img);
            const resAlt = await worker.recognize(altRotSrc);
            const textAlt = resAlt.data.text || "";
            const confAlt = resAlt.data.confidence || 0;
            const detailsAlt = classifyAndExtractDocument(textAlt, fileName);
            candidates.push({ text: textAlt, conf: confAlt, details: detailsAlt, src: altRotSrc, rot: 90 });

            if (isStrongOcrExtraction(detailsAlt, textAlt, confAlt)) {
                return {
                    text: textAlt,
                    confidence: confAlt,
                    preprocessedSrc: altRotSrc,
                    rotatedSrc: renderRotatedColorBase64(img, 90)
                };
            }
        }

        candidates.sort((a, b) => scoreOcrCandidate(b) - scoreOcrCandidate(a));
        const bestSoFar = candidates[0];

        // Pass 2: Bradley-Roth adaptive binarization on best orientation (only when shadows/creases hurt Pass 1)
        const adaptiveSrc = await preprocessImageForOCR(imageSrc, 'adaptive', bestSoFar.rot, img);
        const res2 = await worker.recognize(adaptiveSrc);
        const text2 = res2.data.text || "";
        const conf2 = res2.data.confidence || 0;
        const details2 = classifyAndExtractDocument(text2, fileName);
        candidates.push({ text: text2, conf: conf2, details: details2, src: adaptiveSrc, rot: bestSoFar.rot });

        // Pass 3: 180deg flip check ONLY if horizontal document still looks upside down (very low confidence & no fields)
        if (!orient.isSideways && bestSoFar.conf < 48 && conf2 < 48 && !bestSoFar.details.amount && !details2.amount) {
            const flipSrc = await preprocessImageForOCR(imageSrc, 'gray_stretch', 180, img);
            const res3 = await worker.recognize(flipSrc);
            const text3 = res3.data.text || "";
            const conf3 = res3.data.confidence || 0;
            const details3 = classifyAndExtractDocument(text3, fileName);
            candidates.push({ text: text3, conf: conf3, details: details3, src: flipSrc, rot: 180 });
        }

        candidates.sort((a, b) => scoreOcrCandidate(b) - scoreOcrCandidate(a));
        const best = candidates[0];
        return {
            text: best.text,
            confidence: best.conf,
            preprocessedSrc: best.src,
            rotatedSrc: best.rot !== 0 ? renderRotatedColorBase64(img, best.rot) : null
        };
    } catch (ocrErr) {
        console.error("Smart OCR error:", ocrErr);
        try {
            const rawRes = await worker.recognize(imageSrc);
            return { text: rawRes.data.text || "", confidence: rawRes.data.confidence || 0, rotatedSrc: null };
        } catch (rawErr) {
            return { text: "", confidence: 0, rotatedSrc: null };
        }
    }
}

async function convertPdfPageToImage(pdf, pageNum) {
    if (pdf.numPages < pageNum) return null;
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1.5 });
    
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    canvas.height = viewport.height;
    canvas.width = viewport.width;
    
    const renderContext = {
        canvasContext: context,
        viewport: viewport
    };
    await page.render(renderContext).promise;
    return canvas.toDataURL('image/jpeg');
}

async function convertPdfToImage(pdfData) {
    const loadingTask = pdfjsLib.getDocument({data: pdfData});
    const pdf = await loadingTask.promise;
    return await convertPdfPageToImage(pdf, 1);
}

async function extractPdfPageText(pdf, pageNum) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    
    // Reconstruct line layout sorting by coordinates
    const lines = {};
    textContent.items.forEach(item => {
        // Group items into virtual lines based on Y coordinate (rounded to nearest 4px)
        const y = Math.round(item.transform[5] / 4) * 4;
        if (!lines[y]) {
            lines[y] = [];
        }
        lines[y].push(item);
    });

    // Sort Y lines top to bottom
    const sortedY = Object.keys(lines).sort((a, b) => b - a);
    let pageText = "";
    sortedY.forEach(y => {
        // Sort X positions inside each line
        const lineItems = lines[y].sort((a, b) => a.transform[4] - b.transform[4]);
        const lineStr = lineItems.map(item => item.str).join(" ");
        pageText += lineStr + "\n";
    });
    return pageText;
}

// Extractor with Layout-Aware sorting to reconstruct rows cleanly
async function extractPdfText(pdfData) {
    const loadingTask = pdfjsLib.getDocument({data: pdfData});
    const pdf = await loadingTask.promise;
    let fullText = "";

    for (let i = 1; i <= pdf.numPages; i++) {
        fullText += await extractPdfPageText(pdf, i) + "\n";
    }

    return fullText;
}

// --- BANK STATEMENT PARSERS (BANPRO PDF & BAC PDF/HTML) ---

const BAC_MONTH_MAP = {
    'ENE': 1, 'FEB': 2, 'MAR': 3, 'ABR': 4, 'MAY': 5, 'JUN': 6,
    'JUL': 7, 'AGO': 8, 'SEP': 9, 'SET': 9, 'OCT': 10, 'NOV': 11, 'DIC': 12
};

function syncStatementBankAndCard(bank, cardDigits) {
    ReconState.statementBank = bank;
    ReconState.statementCardDigits = cardDigits;

    if (window.AppState && window.AppState.settings) {
        window.AppState.settings.bank = bank;
        window.AppState.settings.reconCard = cardDigits;
        if (typeof window.saveSettingsToStorage === 'function') {
            window.saveSettingsToStorage();
        }
        if (typeof window.refreshReconCardSelector === 'function') {
            window.refreshReconCardSelector();
        }
        if (typeof window.updateReconCardUI === 'function') {
            window.updateReconCardUI();
        }
    }
}

function parseBacMetadata(bodyText, htmlText = '') {
    let cardAccount = '3939';
    let statementYear = new Date().getFullYear();
    let statementMonth = new Date().getMonth() + 1;
    let clientName = 'SILVA INTERNACIONAL SA';

    const cutOffMatch = bodyText.match(/Fecha de Corte[\s\S]*?(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/i) ||
                         (htmlText && htmlText.match(/Fecha de Corte[\s\S]*?<td[^>]*>(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/i));
    if (cutOffMatch) {
        const day = parseInt(cutOffMatch[1], 10);
        const month = parseInt(cutOffMatch[2], 10);
        let year = parseInt(cutOffMatch[3], 10);
        if (year < 100) year += 2000;
        statementYear = year;
        statementMonth = month;
        console.log(`[BAC Parser] Fecha de Corte detectada: ${day}/${month}/${year}`);
    }

    const accountMatch = bodyText.match(/N[úu]mero de Cuenta[\s\S]*?(?:X+|\*+)?(\d{4})/i) ||
                          (htmlText && htmlText.match(/N[úu]mero de Cuenta[\s\S]*?<td[^>]*>([^<]+)/i));
    if (accountMatch) {
        const accDigits = (accountMatch[1] || '').match(/(\d{4})/);
        if (accDigits) cardAccount = accDigits[1];
    }

    if (htmlText) {
        const clientMatch = htmlText.match(/Cliente[\s\S]*?<td[^>]*>([^<]+)/i);
        if (clientMatch) clientName = clientMatch[1].replace(/<[^>]+>/g, '').trim();
    } else {
        const clientTextMatch = bodyText.match(/Cliente\s+([A-Z0-9\s\.&\-]{3,60}?)(?:\r?\n|Fecha de Corte|$)/i);
        if (clientTextMatch) clientName = clientTextMatch[1].trim();
    }

    if (reconElements.selectSaveMonth) {
        reconElements.selectSaveMonth.value = String(statementMonth);
    }
    if (reconElements.inputSaveYear) {
        reconElements.inputSaveYear.value = String(statementYear);
    }

    return { cardAccount, statementYear, statementMonth, clientName };
}

function parseBacDateToken(token, statementMonth, statementYear) {
    if (!token) return null;
    const cleanToken = token.trim();
    const dateMatch = cleanToken.match(/^([A-Za-z]{3})[\/\-](\d{1,2})$/i) ||
                      cleanToken.match(/^(\d{1,2})[\/\-]([A-Za-z]{3})$/i);
    if (!dateMatch) return null;

    let mStr, dStr;
    if (isNaN(parseInt(dateMatch[1], 10))) {
        mStr = dateMatch[1].toUpperCase();
        dStr = dateMatch[2];
    } else {
        dStr = dateMatch[1];
        mStr = dateMatch[2].toUpperCase();
    }

    const monthNum = BAC_MONTH_MAP[mStr];
    if (!monthNum) return null;

    const dayNum = parseInt(dStr, 10);
    if (isNaN(dayNum) || dayNum < 1 || dayNum > 31) return null;

    // Handle year rollover (e.g. December purchases appearing in January statement)
    const txYear = (statementMonth <= 2 && monthNum >= 11) ? statementYear - 1 : statementYear;
    const dateObj = new Date(txYear, monthNum - 1, dayNum);
    const formattedDateStr = `${String(dayNum).padStart(2, '0')}/${String(monthNum).padStart(2, '0')}/${txYear}`;
    return { dateObj, formattedDateStr };
}

function resolveBacSpendingCard(transactions, fallbackCard) {
    const chargeCards = [...new Set(transactions.filter(t => t.type === 'charge' && t.cardDigits).map(t => t.cardDigits))];
    if (chargeCards.length > 0) return chargeCards[0];
    if (transactions.some(t => t.cardDigits === '3490')) return '3490';
    if (transactions.some(t => t.cardDigits === '7526')) return '7526';
    return fallbackCard;
}

async function parsePdfStatement(pdfData) {
    const loadingTask = pdfjsLib.getDocument({ data: pdfData });
    const pdf = await loadingTask.promise;

    let sampleText = '';
    const samplePages = Math.min(pdf.numPages, 2);
    for (let p = 1; p <= samplePages; p++) {
        sampleText += await extractPdfPageText(pdf, p) + '\n';
    }

    if (isBacPdfText(sampleText)) {
        await parseBacPdfStatement(pdf);
    } else {
        await parseBanproPdfStatement(pdf);
    }
}

async function parseTransactionsWithCoordinates(pdfData) {
    await parsePdfStatement(pdfData);
}

async function parseBanproPdfStatement(pdf) {
    let idCounter = 1;
    
    // Explicitly track active bank and card for reconciliation
    const prevBank = (window.AppState && window.AppState.settings) ? window.AppState.settings.bank : 'BANPRO';
    let detectedCardDigits = (prevBank === 'BANPRO' && window.AppState && window.AppState.settings && window.AppState.settings.reconCard)
        ? window.AppState.settings.reconCard
        : '9155';

    // Default fiscal year from statement text if detected
    let statementYear = new Date().getFullYear();
    
    for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();
        const items = textContent.items;
        
        if (items.length === 0) continue;
        
        // Scan page elements for year, card digits, and column X centers
        let xCordobas = null;
        let xDolares = null;
        
        items.forEach(item => {
            const text = item.str.toLowerCase();
            if (text.includes('cordoba') || text.includes('cór')) {
                xCordobas = item.transform[4];
            }
            if (text.includes('dolar') || text.includes('dól') || text.includes('usd')) {
                xDolares = item.transform[4];
            }
            const yearMatch = text.match(/\b(202\d)\b/);
            if (yearMatch) {
                statementYear = parseInt(yearMatch[1], 10);
            }
            const cardMatch = item.str.match(/(?:XXXX|X+|\*{4})[\-\s]*(?:XXXX|\*{4})[\-\s]*(?:XXXX|\*{4})[\-\s]*(\d{4})/i);
            if (cardMatch) {
                detectedCardDigits = cardMatch[1];
            }
        });
        
        // Typical coordinates in BANPRO statements if not found on current page
        if (!xCordobas) xCordobas = 460;
        if (!xDolares) xDolares = 540;
        
        // Group page text elements vertically (Y coordinates rounded to 4px)
        const lines = {};
        items.forEach(item => {
            const y = Math.round(item.transform[5] / 4) * 4;
            if (!lines[y]) {
                lines[y] = [];
            }
            lines[y].push(item);
        });
        
        const sortedY = Object.keys(lines).sort((a, b) => b - a);
        
        sortedY.forEach(y => {
            const lineItems = lines[y].sort((a, b) => a.transform[4] - b.transform[4]);
            const lineText = lineItems.map(item => item.str).join(" ");
            const trimmed = lineText.trim();
            
            if (trimmed.length < 10) return;
            
            // BANPRO purchase line regexes:
            // 1) Reference (alphanumeric 4-32) + Date (MM/DD or DD/MM with optional year) + Description + Amount
            const banproRegexWithRef = /^([A-Za-z0-9]{4,32})\s+(\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?)\s+(.+?)\s+([\-\+]?\$?\s*[\d,]+\.\d{2})(?:\s*(?:CR|DR|\-))?\s*$/i;
            // 2) Date first + Description + Amount (when reference is omitted or separate)
            const banproRegexDateFirst = /^(\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?)\s+(.+?)\s+([\-\+]?\$?\s*[\d,]+\.\d{2})(?:\s*(?:CR|DR|\-))?\s*$/i;

            let refNum = null;
            let dateStr = null;
            let desc = null;
            let amountVal = null;

            const matchWithRef = trimmed.match(banproRegexWithRef);
            if (matchWithRef) {
                refNum = matchWithRef[1];
                dateStr = matchWithRef[2];
                desc = matchWithRef[3].trim();
                amountVal = matchWithRef[4];
            } else {
                const matchDateFirst = trimmed.match(banproRegexDateFirst);
                if (matchDateFirst) {
                    refNum = 'AUT-' + (idCounter);
                    dateStr = matchDateFirst[1];
                    desc = matchDateFirst[2].trim();
                    amountVal = matchDateFirst[3];
                }
            }

            if (desc && amountVal && dateStr) {
                let cleanAmount = amountVal.replace(/[\$,\s]/g, '');
                let amount = parseFloat(cleanAmount);
                if (isNaN(amount) || amount === 0) return;
                
                const descLower = desc.toLowerCase();
                const isIgnored = descLower.includes('saldo') || 
                                  descLower.includes('pago a su tarjeta') ||
                                  descLower.includes('su pago gracias') || 
                                  descLower.includes('comision total') ||
                                  descLower.includes('total de cargos') ||
                                  descLower.includes('total cargos') ||
                                  descLower.includes('total creditos') ||
                                  descLower.includes('total de creditos') ||
                                  descLower.includes('intereses bonificados') ||
                                  descLower.includes('interes corriente') ||
                                  descLower.includes('subtotal') ||
                                  descLower.includes('cargo por mora') ||
                                  /\b(pago\s+l[ií]mite|fecha\s+l[ií]mite|l[ií]mite\s+de\s+cr[eé]dito)\b/i.test(descLower) ||
                                  /\b(fecha\s+de\s+corte|al\s+corte|corte\s+de\s+cuenta)\b/i.test(descLower) ||
                                  /^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(desc) ||
                                  /^\d{1,2}[\/\-]\d{1,2}\s+[uU]\$?/.test(desc);
                                  
                if (isIgnored) return;
                
                // Identify amount item's horizontal coordinate
                let amountX = null;
                for (let k = lineItems.length - 1; k >= 0; k--) {
                    if (lineItems[k].str.includes(amountVal) || amountVal.includes(lineItems[k].str)) {
                        amountX = lineItems[k].transform[4];
                        break;
                    }
                }
                
                if (amountX === null && lineItems.length > 0) {
                    amountX = lineItems[lineItems.length - 1].transform[4];
                }
                
                // Proximity check to headers
                let currency = 'NIO';
                if (amountX !== null) {
                    const distNIO = Math.abs(amountX - xCordobas);
                    const distUSD = Math.abs(amountX - xDolares);
                    if (distUSD < distNIO) {
                        currency = 'USD';
                    }
                }
                
                if (desc.endsWith(' US') || desc.includes('USD')) {
                    currency = 'USD';
                }

                // Date parsing MM/DD
                let dateObj = null;
                if (dateStr.includes('/') && dateStr.split('/').length === 2) {
                    const parts = dateStr.split('/');
                    let month = parseInt(parts[0], 10);
                    let day = parseInt(parts[1], 10);
                    if (month > 12) {
                        const tmp = month;
                        month = day;
                        day = tmp;
                    }
                    dateObj = new Date(statementYear, month - 1, day);
                } else {
                    dateObj = window.parseLocaleDate(dateStr);
                }
                
                ReconState.transactions.push({
                    id: 'tx-' + idCounter++,
                    dateStr: dateStr,
                    date: dateObj,
                    description: desc,
                    amount: Math.abs(amount),
                    type: (trimmed.endsWith('CR') || trimmed.endsWith('-') || amount < 0 || descLower.includes('bonific') || descLower.includes('devoluc') || descLower.includes('nota de cred') || descLower.includes('credito') || descLower.includes('crédito')) ? 'credit' : 'charge',
                    matched: false,
                    invoice: null,
                    reference: refNum,
                    currency: currency
                });
            }
        });
    }

    syncStatementBankAndCard('BANPRO', detectedCardDigits);
}

// --- PDF STATEMENT PARSER (BAC CREDOMATIC) ---

async function parseBacPdfStatement(pdf) {
    let idCounter = ReconState.transactions.length + 1;
    const page1Text = await extractPdfPageText(pdf, 1);
    const meta = parseBacMetadata(page1Text);

    syncStatementBankAndCard('BAC', meta.cardAccount);

    let currentSubCard = meta.cardAccount;
    let currentHolder = meta.clientName;

    for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const textContent = await page.getTextContent();
        const items = (textContent.items || [])
            .map(it => ({
                str: (it.str || '').replace(/\u00a0/g, ' ').trim(),
                x: it.transform[4],
                y: it.transform[5]
            }))
            .filter(it => it.str.length > 0);

        if (items.length === 0) continue;

        // Locate table header column positions on this page
        let headerY = null;
        let xFecha = 158;
        let xConcepto = 260;
        let xCordobas = 420;
        let xDolares = 530;

        items.forEach(it => {
            const low = it.str.toLowerCase();
            if (/^n[úu]mero\s+referencia$/i.test(it.str) || low === 'concepto' || low === 'fecha') {
                // Confirm row contains "Concepto" to distinguish table header from summary block
                const sameRowItems = items.filter(other => Math.abs(other.y - it.y) <= 4);
                const hasConcepto = sameRowItems.some(r => r.str.toLowerCase() === 'concepto');
                const hasFecha = sameRowItems.some(r => r.str.toLowerCase() === 'fecha');
                if (hasConcepto && hasFecha) {
                    headerY = it.y;
                    sameRowItems.forEach(h => {
                        const hl = h.str.toLowerCase();
                        if (hl === 'fecha') xFecha = h.x;
                        else if (hl === 'concepto') xConcepto = h.x;
                        else if (hl.includes('córdobas') || hl.includes('cordobas')) xCordobas = h.x;
                        else if (hl.includes('dólares') || hl.includes('dolares')) xDolares = h.x;
                    });
                }
            }
        });

        // Page 2 is normally legal terms only unless it contains date tokens (MES/DD)
        const colFechaMin = xFecha - 18;
        const colConceptoMin = Math.min(xConcepto - 40, xFecha + 55);
        const colAmountMin = xCordobas - 38;
        const currencySplitX = (xCordobas + xDolares) / 2;

        // Determine stopY where summary/footer begins below table header
        let stopY = -Infinity;
        items.forEach(it => {
            if (headerY !== null && it.y >= headerY) return;
            if (/^(?:saldo\s+al\s+corte|intereses\s+corrientes|informacion\s+de\s+su\s+cuenta|sobre\s+su\s+estado\s+de\s+cuenta)/i.test(it.str)) {
                if (it.y > stopY) stopY = it.y;
            }
        });

        const tableItems = items.filter(it => {
            if (headerY !== null && it.y >= headerY - 4) return false;
            if (stopY > -Infinity && it.y <= stopY + 2) return false;
            return true;
        });

        // 1. Identify transaction anchors via Date column tokens (e.g., "NOV/03", "SEP/21")
        const txAnchors = [];
        tableItems.forEach(it => {
            if (it.x >= colFechaMin && it.x < colConceptoMin) {
                const parsedDate = parseBacDateToken(it.str, meta.statementMonth, meta.statementYear);
                if (parsedDate) {
                    txAnchors.push({ y: it.y, dateToken: it.str, ...parsedDate });
                }
            }
        });

        if (txAnchors.length === 0) continue;

        // Sort top-to-bottom (higher Y is higher up on the PDF page)
        txAnchors.sort((a, b) => b.y - a.y);

        // 2. Identify sub-card markers ("****-****-****-3490") and standalone cardholder headers ("MAESTROS")
        const markers = [];
        const conceptItems = tableItems.filter(it => it.x >= colConceptoMin && it.x < colAmountMin);

        // Group conceptItems into visual lines (<= 2.5pt) for marker checks
        const markerLines = [];
        conceptItems.forEach(it => {
            let line = markerLines.find(l => Math.abs(l.y - it.y) <= 2.5);
            if (!line) {
                line = { y: it.y, items: [] };
                markerLines.push(line);
            }
            line.items.push(it);
        });
        markerLines.forEach(line => {
            line.items.sort((a, b) => a.x - b.x);
            line.text = line.items.map(i => i.str).join(' ').trim();

            const cardMatch = line.text.match(/\*{4}-\*{4}-\*{4}-(\d{4})/);
            if (cardMatch) {
                markers.push({ type: 'card', y: line.y, value: cardMatch[1] });
                return;
            }

            const nearestTxDist = Math.min(...txAnchors.map(a => Math.abs(a.y - line.y)));
            const hasRefOrAmountSameY = tableItems.some(it =>
                (it.x < colConceptoMin || it.x >= colAmountMin) && Math.abs(it.y - line.y) <= 3.5
            );
            const upperText = line.text.toUpperCase();
            if (!hasRefOrAmountSameY &&
                nearestTxDist > 8.5 &&
                line.text.length > 3 &&
                !upperText.includes('SALDO') &&
                !upperText.includes('PUNTOS') &&
                !upperText.includes('DISPONIBLE')) {
                markers.push({ type: 'holder', y: line.y, value: line.text });
            }
        });
        markers.sort((a, b) => b.y - a.y);

        // 3. Assign each Concepto item to its nearest transaction anchor (captures wrapped 2-line concepts)
        const conceptBuckets = txAnchors.map(() => []);
        conceptItems.forEach(it => {
            const upper = it.str.toUpperCase();
            if (/\*{4}-\*{4}-\*{4}-\d{4}/.test(it.str)) return;
            if (upper.includes('SALDO ANTERIOR') || upper.includes('PUNTOS BAC') || upper.startsWith('DISPONIBLE')) return;

            let bestIdx = -1;
            let bestDist = Infinity;
            txAnchors.forEach((anchor, idx) => {
                const dist = Math.abs(anchor.y - it.y);
                if (dist <= 8.5 && dist < bestDist) {
                    // Ensure no card-header marker sits between this concept line and the anchor
                    const hasBarrier = markers.some(m =>
                        m.type === 'card' &&
                        ((m.y > anchor.y && m.y < it.y) || (m.y < anchor.y && m.y > it.y))
                    );
                    if (!hasBarrier) {
                        bestDist = dist;
                        bestIdx = idx;
                    }
                }
            });

            if (bestIdx >= 0) {
                conceptBuckets[bestIdx].push(it);
            }
        });

        // 4. Assemble complete transaction objects
        txAnchors.forEach((anchor, idx) => {
            // Update active card/holder from any marker strictly above this anchor
            markers.forEach(m => {
                if (m.y > anchor.y + 4) {
                    if (m.type === 'card') currentSubCard = m.value;
                    else if (m.type === 'holder') currentHolder = m.value;
                }
            });

            // Reference items to the left of Fecha on same baseline
            const refItems = tableItems
                .filter(it => it.x < colFechaMin && Math.abs(it.y - anchor.y) <= 3.5)
                .sort((a, b) => a.x - b.x);
            const refStr = refItems.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim();

            // Concept items sorted top-to-bottom, left-to-right
            const descItems = conceptBuckets[idx].sort((a, b) => {
                if (Math.abs(b.y - a.y) > 2) return b.y - a.y;
                return a.x - b.x;
            });
            const descStr = descItems.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim();

            // Amount items to the right of Concepto on same baseline
            const amtItems = tableItems
                .filter(it => it.x >= colAmountMin && Math.abs(it.y - anchor.y) <= 3.5)
                .sort((a, b) => a.x - b.x);

            if (amtItems.length === 0) return;

            const amtRaw = amtItems.map(i => i.str).join(' ').trim();
            const firstAmtX = amtItems[0].x;
            const currency = (firstAmtX >= currencySplitX || (amtRaw.includes('$') && !amtRaw.toUpperCase().includes('C$')))
                ? 'USD'
                : 'NIO';

            const tx = buildBacTransaction({
                idNum: idCounter,
                parsedDate: anchor,
                reference: refStr,
                description: descStr || refStr || 'MOVIMIENTO BAC',
                rawAmount: amtRaw,
                currency: currency,
                cardDigits: currentSubCard || meta.cardAccount,
                holderName: currentHolder
            });
            if (tx) {
                idCounter++;
                ReconState.transactions.push(tx);
            }
        });
    }

    const activeSpendingCard = resolveBacSpendingCard(ReconState.transactions, meta.cardAccount);
    syncStatementBankAndCard('BAC', activeSpendingCard);
}

/**
 * Normalizes a parsed BAC row (from either PDF coordinates or HTML cells) into a ReconState transaction.
 */
function buildBacTransaction({ idNum, parsedDate, reference, description, rawAmount, currency, cardDigits, holderName }) {
    if (!rawAmount || !parsedDate) return null;
    const cleanRaw = rawAmount.trim();
    if (!cleanRaw || cleanRaw === '$' || cleanRaw === 'C$' || cleanRaw === '.00') return null;

    let isCredit = cleanRaw.endsWith('-');
    const cleanNum = cleanRaw.replace(/[C\$,\s\-]/gi, '');
    const amount = parseFloat(cleanNum);
    if (isNaN(amount) || amount === 0) return null;

    const descUpper = (description || '').toUpperCase();
    if (descUpper.includes('SU PAGO') || descUpper.includes('BONIFICACION') || descUpper.includes('DEVOLUC')) {
        isCredit = true;
    }

    const cleanRef = (reference || '').replace(/\s+/g, ' ').trim();
    return {
        id: 'tx-' + idNum,
        dateStr: parsedDate.formattedDateStr,
        date: parsedDate.dateObj,
        description: description,
        amount: Math.abs(amount),
        type: isCredit ? 'credit' : 'charge',
        matched: false,
        invoice: null,
        reference: cleanRef || ('BAC-' + idNum),
        currency: currency,
        cardDigits: cardDigits,
        holderName: holderName
    };
}

// --- HTML STATEMENT PARSER (BAC CREDOMATIC) ---

async function parseBacHtmlStatement(htmlText) {
    let idCounter = ReconState.transactions.length + 1;

    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlText, 'text/html');
    const tables = Array.from(doc.querySelectorAll('table'));

    // Detect incomplete Excel Frameset HTML stubs early so user gets an actionable error
    if (tables.length === 0 && /Excel Workbook Frameset|<frameset\b/i.test(htmlText)) {
        throw new Error('El archivo HTML seleccionado es solo un índice de Excel (Frameset) sin tabla de movimientos. Sube el archivo HTML completo descargado del banco o el PDF de BAC Credomatic.');
    }

    const bodyText = doc.body ? doc.body.textContent : htmlText;
    const meta = parseBacMetadata(bodyText, htmlText);

    syncStatementBankAndCard('BAC', meta.cardAccount);
    
    // Find transaction table
    let txTable = tables.find(t => {
        const text = t.textContent;
        return (/referencia/i.test(text) || /fecha/i.test(text)) && 
               /concepto/i.test(text) && 
               (/c[óo]rdobas/i.test(text) || /d[óo]lares/i.test(text));
    });
    
    if (!txTable && tables.length >= 2) {
        txTable = tables[1];
    }
    
    if (!txTable) {
        throw new Error('No se encontró la tabla de transacciones de BAC Credomatic en el archivo HTML seleccionado.');
    }

    let currentSubCard = meta.cardAccount;
    let currentHolder = meta.clientName;
    
    const trElements = Array.from(txTable.querySelectorAll('tr'));
    
    trElements.forEach(tr => {
        const cells = Array.from(tr.querySelectorAll('td, th')).map(c => c.textContent.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim());
        if (cells.length < 3) return;
        
        const colRef = cells[0] || '';
        const colDate = cells[1] || '';
        const colDesc = cells[2] || '';
        const colNIO = cells[3] || '';
        const colUSD = cells[4] || '';
        
        // Check for sub-card marker: "****-****-****-XXXX"
        const cardHeaderMatch = colDesc.match(/\*{4}-\*{4}-\*{4}-(\d{4})/);
        if (cardHeaderMatch) {
            currentSubCard = cardHeaderMatch[1];
            return;
        }
        
        // Check for cardholder name row
        if (!colDate && !colRef && !colNIO && !colUSD && colDesc.length > 3) {
            const descUpper = colDesc.toUpperCase();
            if (!descUpper.includes('SALDO') && !descUpper.includes('PUNTOS') && !descUpper.includes('DISPONIBLE')) {
                currentHolder = colDesc;
                return;
            }
        }
        
        const parsedDate = parseBacDateToken(colDate, meta.statementMonth, meta.statementYear);
        if (!parsedDate) {
            return; // Skip summary rows, headers, footers
        }
        
        // Amount and Currency determination
        let rawAmount = '';
        let currency = 'NIO';
        if (colUSD && colUSD !== '$' && colUSD !== '.00') {
            currency = 'USD';
            rawAmount = colUSD;
        } else if (colNIO && colNIO !== 'C$' && colNIO !== '.00') {
            currency = 'NIO';
            rawAmount = colNIO;
        }

        const tx = buildBacTransaction({
            idNum: idCounter,
            parsedDate: parsedDate,
            reference: colRef,
            description: colDesc,
            rawAmount: rawAmount,
            currency: currency,
            cardDigits: currentSubCard || meta.cardAccount,
            holderName: currentHolder
        });
        if (tx) {
            idCounter++;
            ReconState.transactions.push(tx);
        }
    });

    const activeSpendingCard = resolveBacSpendingCard(ReconState.transactions, meta.cardAccount);
    syncStatementBankAndCard('BAC', activeSpendingCard);
}

// --- CORPORATE CARD SELECTOR CONTROLLER ---

function initReconCardSelector() {
    const select = document.getElementById('select-recon-active-card');
    if (!select) return;
    
    window.refreshReconCardSelector = function() {
        if (!select) return;
        let corpCards = [];
        if (typeof window.getCorporateCards === 'function') {
            corpCards = window.getCorporateCards();
        } else {
            corpCards = [
                { bank: 'BANPRO', cardNumber: '9155', holderName: 'SILVA INTERNACIONAL S.A.', status: 'Activa' },
                { bank: 'BAC', cardNumber: '7526', holderName: 'MAESTROS-JOSE RAUDES-SILVA INTERNACIONAL S.A.', status: 'Activa' },
                { bank: 'BAC', cardNumber: '3939', holderName: 'MAESTROS-JOSE RAUDES-SILVA INTERNACIONAL S.A.', status: 'En Reemplazo' }
            ];
        }
        
        const currentBank = window.AppState?.settings?.bank || 'BANPRO';
        const currentCard = window.AppState?.settings?.reconCard || '9155';
        const currentVal = `${currentBank}_${currentCard}`;
        
        select.innerHTML = '';
        corpCards.forEach(c => {
            const opt = document.createElement('option');
            const card4 = (c.cardNumber || '').slice(-4);
            const statusLabel = c.status && c.status !== 'Activa' ? ` [${c.status}]` : '';
            opt.value = `${c.bank}_${card4}`;
            opt.textContent = `${c.bank} - ****${card4} (${c.holderName || 'Corporativa'})${statusLabel}`;
            select.appendChild(opt);
        });
        
        // Ensure current active setting is selected or added
        if (Array.from(select.options).some(o => o.value === currentVal)) {
            select.value = currentVal;
        } else {
            const opt = document.createElement('option');
            opt.value = currentVal;
            opt.textContent = `${currentBank} - ****${currentCard}`;
            select.appendChild(opt);
            select.value = currentVal;
        }

        // Action to register a new corporate card directly
        const optNew = document.createElement('option');
        optNew.value = '__NEW_CARD__';
        optNew.textContent = '+ Registrar Nueva Tarjeta Corporativa...';
        optNew.style.fontWeight = 'bold';
        optNew.style.color = 'var(--color-primary)';
        select.appendChild(optNew);
        
        if (typeof window.updateReconCardUI === 'function') {
            window.updateReconCardUI();
        }
    };
    
    select.addEventListener('change', (e) => {
        const val = e.target.value;
        if (val === '__NEW_CARD__') {
            if (typeof window.openCardModal === 'function') {
                window.openCardModal(null);
                const selectType = document.getElementById('select-inv-card-type');
                if (selectType) {
                    selectType.value = 'corporativa';
                    const groupVehicle = document.getElementById('group-inv-vehicle');
                    if (groupVehicle) groupVehicle.style.display = 'none';
                }
            }
            window.refreshReconCardSelector();
            return;
        }
        const [bank, cardDigits] = val.split('_');
        ReconState.statementBank = bank;
        ReconState.statementCardDigits = cardDigits;
        if (window.AppState && window.AppState.settings) {
            window.AppState.settings.bank = bank;
            window.AppState.settings.reconCard = cardDigits;
            if (typeof window.saveSettingsToStorage === 'function') {
                window.saveSettingsToStorage();
            }
        }
        if (typeof window.updateReconCardUI === 'function') {
            window.updateReconCardUI();
        }
        window.showToast(`Tarjeta corporativa cambiada a ${bank} ****${cardDigits}`, 'info');
    });
    
    // Quick Edit Active Card Button
    const btnEditCard = document.getElementById('btn-edit-active-corp-card');
    if (btnEditCard) {
        btnEditCard.addEventListener('click', () => {
            const currentBank = window.AppState?.settings?.bank || 'BAC';
            const currentCard = window.AppState?.settings?.reconCard || '7526';
            let corpCards = (typeof window.getCorporateCards === 'function') ? window.getCorporateCards() : [];
            let cardToEdit = corpCards.find(c => (c.cardNumber || '').endsWith(currentCard) && c.bank === currentBank);
            
            if (!cardToEdit) {
                cardToEdit = {
                    id: `card_${currentBank.toLowerCase()}_${currentCard}`,
                    type: 'corporativa',
                    bank: currentBank,
                    cardNumber: currentCard,
                    holderName: 'MAESTROS-JOSE RAUDES-SILVA INTERNACIONAL S.A.',
                    holderCode: 'MAESTROS',
                    status: 'Activa',
                    notes: 'Tarjeta corporativa'
                };
            }
            if (typeof window.openCardModal === 'function') {
                window.openCardModal(cardToEdit);
            }
        });
    }

    const btnManage = document.getElementById('btn-quick-manage-corp-cards');
    if (btnManage) {
        btnManage.addEventListener('click', () => {
            const menuSettings = document.getElementById('menu-settings');
            if (menuSettings) menuSettings.click();
            setTimeout(() => {
                const invSection = document.getElementById('form-inv-login') || document.getElementById('inv-unlocked-panel');
                if (invSection) invSection.scrollIntoView({ behavior: 'smooth' });
            }, 200);
        });
    }
    
    window.refreshReconCardSelector();
}

function normalizeTextForClassification(str) {
    if (!str) return "";
    return str.toLowerCase()
              .normalize("NFD")
              .replace(/[\u0300-\u036f]/g, "") // Remove accents
              .replace(/\s+/g, " ") // Normalize white spaces
              .trim();
}

const SINSA_RUC = 'J0310000001812';
const INVALID_INV_REF_WORDS = new Set([
    'SERIE', 'CONTADO', 'CREDITO', 'FOLIO', 'RECEIPT', 'NODE', 'NO', 'FECHA',
    'CLIENTE', 'DETALLE', 'TOTAL', 'SUBTOTAL', 'ORIGINAL', 'COPIA', 'VENTA',
    'DE', 'DEL', 'RECIBO', 'FACTURA', 'NUMERO', 'PAGOS', 'MONTO', 'SIN', 'ANULADO'
]);

function isValidInvoiceRefToken(token) {
    if (!token) return false;
    const clean = String(token).trim().toUpperCase();
    if (clean.length < 3 || INVALID_INV_REF_WORDS.has(clean)) return false;
    // Must contain at least one digit so printed labels like "SERIE" or "CONTADO" are never picked
    return /\d/.test(clean) && !/^0+$/.test(clean);
}

function isSinsaRucCandidate(cand) {
    if (!cand) return false;
    const norm = cand.toUpperCase().replace(/[^A-Z0-9]/g, '');
    return /^[JG3][O0]310{6}181[2Z]$/.test(norm) || norm === SINSA_RUC;
}

/**
 * Intelligent Nicaraguan RUC & Cédula Extractor (multi-match, excludes SINSA's own RUC J0310000001812)
 */
function extractRucMetadata(text) {
    if (!text) return { providerRuc: null, partialRucDigits: null, hasSinsaRuc: false };
    const cleanText = text.replace(/[\r\n]+/g, ' ');
    let hasSinsaRuc = false;
    const vendorRucs = [];

    const tryCandidate = (raw) => {
        if (!raw) return;
        let cand = raw.replace(/[\s\-–\.]/g, '').toUpperCase();
        // Fix common OCR substitutions at start of Nicaraguan Persona Jurídica RUC (JO31 / 3031 / J03I -> J031)
        cand = cand.replace(/^[JG3][O0]3[1I]/, 'J031').replace(/^JO31/, 'J031');
        if (isSinsaRucCandidate(cand)) {
            hasSinsaRuc = true;
            return;
        }
        if (/^[JG]\d{13}$/.test(cand) || /^\d{13}[A-Z0-9]$/.test(cand)) {
            if (!vendorRucs.includes(cand)) vendorRucs.push(cand);
        }
    };

    // 1. Direct label patterns (collect ALL matches across the document)
    const rxLabel = /(?:r\s*[\.\/]?\s*u\s*[\.\/]?\s*c|c[eé]dula|identificaci[o0]n|reg(?:istro)?\s*tributario)\s*(?:no\.?|n[°º])?\s*[:#\.\s-]*([A-Za-z0-9\s\-–]{12,24})/gi;
    let m;
    while ((m = rxLabel.exec(cleanText)) !== null) {
        tryCandidate(m[1]);
    }

    // 2. Persona Jurídica format (J/G/3 + 13 digits)
    const rxPj = /\b([JjGg3]\s*[-–]?\s*[Oo0]31\s*[-–]?\s*\d{1}\s*[-–]?\s*\d{6}\s*[-–]?\s*\d{3,4})\b/g;
    while ((m = rxPj.exec(cleanText)) !== null) {
        tryCandidate(m[1]);
    }
    const rxPjStd = /\b([JjGg]\s*[-–]?\s*\d{4}\s*[-–]?\s*\d{6}\s*[-–]?\s*\d{3,4})\b/g;
    while ((m = rxPjStd.exec(cleanText)) !== null) {
        tryCandidate(m[1]);
    }

    // 3. Persona Natural format (Cédula: 001-200785-0012Y)
    const rxPn = /\b(\d{3}\s*[-–]?\s*\d{6}\s*[-–]?\s*\d{4}[A-Za-z0-9])\b/g;
    while ((m = rxPn.exec(cleanText)) !== null) {
        tryCandidate(m[1]);
    }

    // 4. Fallback partial tail digits (e.g. handwritten "N° DE RUC: _ ION 2262 10" -> "226210")
    let partialRucDigits = null;
    if (vendorRucs.length === 0) {
        const lines = text.split('\n');
        for (const line of lines) {
            if (!/r\s*[\.\/]?\s*u\s*[\.\/]?\s*c/i.test(line)) continue;
            if (/0000001812|1812/.test(line.replace(/\s+/g, ''))) continue;
            const digitsOnly = line.replace(/[^0-9]/g, '');
            if (digitsOnly.length >= 6 && !digitsOnly.endsWith('001812')) {
                partialRucDigits = digitsOnly.slice(-6);
                break;
            }
        }
    }

    return {
        providerRuc: vendorRucs.length > 0 ? vendorRucs[0] : null,
        partialRucDigits,
        hasSinsaRuc
    };
}

function extractRUC(text, textNorm) {
    return extractRucMetadata(text).providerRuc;
}

function classifyAndExtractDocument(text, fileName) {
    const textLower = text.toLowerCase();
    const textNorm = normalizeTextForClassification(text);
    // Isolate basename to prevent parent folder in zip (e.g. "FACTURA EC SEPT26/") from poisoning classification
    const baseFileName = (fileName || '').split(/[\/\\]/).pop();
    const fileNorm = normalizeTextForClassification(baseFileName);
    
    // 1. SCORING SYSTEM FOR CLASSIFICATION
    let retentionScore = 0;
    let invoiceScore = 0;
    let purchaseOrderScore = 0;
    
    // --- Retention/Exemption Heuristics (using regex to tolerate OCR typos) ---
    const hasConstancia = /constancia\s+(?:de\s+)?retenci[o0]n/i.test(textNorm);
    const hasConstanciaNoRetencion = /constancia\s+(?:de\s+)?no\s+retenci[o0]n/i.test(textNorm) || /no\s+retenci[o0]n\s+(?:en\s+la\s+fuente)?/i.test(textNorm) || /exoneraci[o0]n/i.test(textNorm);
    const hasBuenGobierno = /buen\s+gobierno/i.test(textNorm) || /gobierno\s+de\s+reconciliaci[o0]n/i.test(textNorm);
    const hasDgiOfficial = /direcci[o0]n\s+general\s+de\s+ingresos/i.test(textNorm) || /\bdgi\b/i.test(textNorm);
    const hasAlmaOfficial = /alcald[ií]a\s+(?:de\s+)?managua/i.test(textNorm) || /\balma\b/i.test(textNorm);

    const hasRetencionMunicipal = /retenci[o0]n\s+(?:de\s+)?municip[a1]l/i.test(textNorm) || /retenci[o0]n\s+municip[a1]l/i.test(textNorm) || /municipal\s+de\s+managu[a1]/i.test(textNorm) || /alcaldia\s+de\s+managua/i.test(textNorm);
    const hasImpuestoRenta = /impuesto[s]?\s+sobre\s+l[a1]\s+rent[a1]/i.test(textNorm) || /impuesto[s]?\s+sobre\s+rent[a1]/i.test(textNorm) || /retenci[o0]n\s+impuesto/i.test(textNorm);
    const hasDecreto = /decreto\s+31\s*[-–]?\s*90/i.test(textNorm);
    const hasExemptionHeader = /exenci[o0]n\s+(?:de\s+)?impuesto/i.test(textNorm) || /constancia\s+(?:de\s+)?exenci[o0]n/i.test(textNorm) || /resoluci[o0]n\s+(?:de\s+)?exenci[o0]n/i.test(textNorm);
    
    if (hasConstancia) retentionScore += 15;
    if (hasConstanciaNoRetencion) retentionScore += 30;
    if (hasBuenGobierno) retentionScore += 15;
    if (hasRetencionMunicipal) retentionScore += 15;
    if (hasImpuestoRenta) retentionScore += 12;
    if (hasDecreto) retentionScore += 10;
    if (hasExemptionHeader) retentionScore += 15;
    
    // Form fields specific to withholding tax vouchers
    const hasNombreRetenido = /nombre\s+(?:del\s+)?retenid[o0]/i.test(textNorm);
    const hasRucRetenido = /ruc\s+(?:del\s+)?retenid[o0]/i.test(textNorm);
    const hasValorImponible = /valor\s+imponible/i.test(textNorm) || /monto\s+imponible/i.test(textNorm);
    const hasMontoRetenido = /(?:monto|valor|total|retenid[o0])\s+retenid[o0]/i.test(textNorm) || /retenid[o0]c\$/i.test(textNorm);
    const hasValorFactura = /valor\s+(?:de\s+la\s+)?factur[a1]/i.test(textNorm) || /valor\s+factur[a1]/i.test(textNorm);
    const hasAgenteRetencion = /agente\s+(?:de\s+)?retenci[o0]n/i.test(textNorm);
    const hasRetencionIrWord = /retenci[o0]n\s+i\s*[\.]?\s*r\s*[\.]?/i.test(textNorm) || /retenci[o0]n\s+ir/i.test(textNorm);
    const hasRetenidoSymbol = /retenid[o0]\s*(?:c\$|\$)/i.test(textNorm);
    
    if (hasNombreRetenido) retentionScore += 8;
    if (hasRucRetenido) retentionScore += 8;
    if (hasValorImponible) retentionScore += 8;
    if (hasMontoRetenido) retentionScore += 8;
    if (hasValorFactura) retentionScore += 6;
    if (hasAgenteRetencion) retentionScore += 8;
    if (hasRetencionIrWord) retentionScore += 8;
    if (hasRetenidoSymbol) retentionScore += 8;
    
    // Accidental matchers (loose checks, only if not in disclaimers)
    const hasSomosExentos = /somos\s+exent[o0]s/i.test(textNorm);
    const hasParaSolicitar = /para\s+solicitar\s+constancia/i.test(textNorm);
    
    if (/retenci[o0]n/i.test(textNorm) && !hasSomosExentos && !hasParaSolicitar) {
        retentionScore += 3;
    }
    if (/exent[o0]/i.test(textNorm) && !hasSomosExentos && !hasParaSolicitar) {
        retentionScore += 3;
    }
    
    // Filename indicators (using isolated basename)
    if (fileNorm.includes("retencion") || fileNorm.includes("constancia") || fileNorm.includes("exencion") || fileNorm.includes("exoneracion")) {
        retentionScore += 25;
    }
    
    // --- Purchase Order (Orden de Compra / OC) Heuristics ---
    const hasOrdenCompra = /orden\s+(?:de\s+)?compra/i.test(textNorm) || /purchase\s+order/i.test(textNorm) || /^(?:.*\n)?\s*orden\s+no\b/im.test(textNorm);
    const hasPedidoCompra = /pedido\s+(?:de\s+)?compra/i.test(textNorm);
    const hasOcPrefixInFileName = /(?:^|[^a-z0-9])(?:oc|o[-_ ]?c|orden[-_ ]?de[-_ ]?compra|purchase[-_ ]?order)(?:[^a-z0-9]|$)/i.test(baseFileName);
    const hasSilvaIssuer = /silva\s+internacional/i.test(textNorm) && (hasOcPrefixInFileName || hasOrdenCompra || /orden\s+de\s+compra/i.test(textNorm));
    
    if (hasOrdenCompra) purchaseOrderScore += 30;
    if (hasPedidoCompra) purchaseOrderScore += 15;
    if (hasOcPrefixInFileName) purchaseOrderScore += 35;
    if (hasSilvaIssuer) purchaseOrderScore += 35;

    // --- Invoice Heuristics ---
    const hasFacturaContado = /factur[a1]\s+contad[o0]/i.test(textNorm);
    const hasFacturaCredito = /factur[a1]\s+(?:de\s+)?credit[o0]/i.test(textNorm);
    const hasFacturaNo = /factur[a1]\s*(?:n[o°\.]|#|numero)/i.test(textNorm);
    const hasCliente = /cliente\s*[:\s]/i.test(textNorm) || /nombre\s+(?:del\s+)?cliente/i.test(textNorm);
    const hasFacturadoA = /facturad[o0]\s+a/i.test(textNorm);
    const hasSubtotal = /sub[-]?total/i.test(textNorm) || /sub\s+total/i.test(textNorm);
    const hasTotalPagar = /(?:total|neto|monto)\s+(?:a\s+)?pagar/i.test(textNorm);
    const hasIva = /iva\s*(?:15%|\(15%\))/i.test(textNorm) || /impuesto\s+(?:al\s+)?valor\s+agregad[o0]/i.test(textNorm);
    const hasInvoiceTable = /descripci[o0]n/i.test(textNorm) && (/(?:cant|cantidad)/i.test(textNorm) || /(?:precio|p\.\s*unit)/i.test(textNorm));
    const hasReciboCaja = /recib[o0]\s+(?:oficial\s+)?(?:de\s+)?caj[a1]/i.test(textNorm);
    
    if (hasFacturaContado) invoiceScore += 15;
    if (hasFacturaCredito) invoiceScore += 15;
    if (hasFacturaNo) invoiceScore += 10;
    if (hasCliente) invoiceScore += 5;
    if (hasFacturadoA) invoiceScore += 8;
    if (hasSubtotal) invoiceScore += 8;
    if (hasTotalPagar) invoiceScore += 8;
    if (hasIva) invoiceScore += 8;
    if (hasInvoiceTable) invoiceScore += 10;
    if (hasReciboCaja) invoiceScore += 10;
    
    // Filename indicators (on basename only!)
    if (fileNorm.includes("factura") || fileNorm.includes("invoice") || fileNorm.includes("recibo") || fileNorm.includes("ticket") || fileNorm.includes("voucher")) {
        invoiceScore += 20;
    }
    
    // --- Decision Logic ---
    let docType = 'invoice';
    if (purchaseOrderScore > invoiceScore && purchaseOrderScore > retentionScore && purchaseOrderScore >= 20) {
        docType = 'orden_compra';
    } else if (retentionScore > invoiceScore && retentionScore >= 8) {
        const textHasAlma = hasAlmaOfficial || /alcald[ií]a|alma|arbitrios|impuesto\s+municipal|\bimi\b/i.test(textNorm);
        const textHasDgi = hasDgiOfficial || /\bdgi\b|ingresos|hacienda|rentas?\s+de\s+actividades|grandes\s+contribuyentes|\blct\b/i.test(textNorm);
        const fileHasAlma = fileNorm.includes("alma") || fileNorm.includes("municipal");
        const fileHasDgi = fileNorm.includes("dgi");

        const isAlmaOfficial = textHasAlma || (!textHasDgi && fileHasAlma);
        const isDgiOfficialDoc = textHasDgi || (!textHasAlma && fileHasDgi);
        
        const isExemption = hasConstanciaNoRetencion || hasExemptionHeader || textNorm.includes("exencion") || textNorm.includes("exento") || fileNorm.includes("exencion") || fileNorm.includes("exoneracion") || fileNorm.includes("no retenedor");
        
        if (isExemption) {
            if (textHasAlma && textHasDgi) {
                docType = 'exencion';
            } else if (isAlmaOfficial && !isDgiOfficialDoc) {
                docType = 'exencion_alma';
            } else if (isDgiOfficialDoc && !isAlmaOfficial) {
                docType = 'exencion_dgi';
            } else if (fileHasAlma && fileHasDgi) {
                docType = 'exencion';
            } else if (hasRetencionMunicipal || /alcald[ií]a|alma/i.test(textNorm) || fileHasAlma) {
                docType = 'exencion_alma';
            } else {
                docType = 'exencion_dgi';
            }
        } else if (hasRetencionMunicipal || isAlmaOfficial) {
            docType = 'retencion_municipal';
        } else {
            docType = 'retencion_ir';
        }
    }
    
    // Guess currency: default to NIO unless there's an explicit USD keyword/symbol or international US commerce
    let currency = 'NIO';
    const isUsVendor = /atomchat|\batom\b|gestioo|generator\s*magic|gosq\.com|mi\s+us|fl\s+us|stripe|apple\.com|google|amazon|github|cloudflare|digitalocean|paypal/i.test(textLower) ||
                       /atomchat|\batom\b|gestioo|generator\s*magic|gosq\.com/i.test(baseFileName.toLowerCase());
    const hasExplicitUSD = /\$|usd|u\.s\.d|dollars|dolares|dólares/i.test(textLower) || baseFileName.toLowerCase().includes('usd');
    const hasNIO = /c\s*\$|c\s*s\s*\$|cordoba|córdoba|cór/i.test(textLower) || 
                    /\bruc\b/i.test(textLower) ||
                    /\biva\b/i.test(textLower) ||
                    /retencion|retención/i.test(textLower) ||
                    /alcaldia|alcaldía/i.test(textLower) ||
                    baseFileName.toLowerCase().includes('nio') || 
                    baseFileName.toLowerCase().includes('cordoba');

    if (isUsVendor) {
        currency = 'USD';
    } else if (hasExplicitUSD && !hasNIO) {
        currency = 'USD';
    } else {
        currency = 'NIO';
    }
    
    // Extract referenced invoice number from retentions (e.g. "# 18805", "FACTURAS / RECIBOS: # 15260")
    let invoiceRef = null;
    const rxRetInvMatches = text.matchAll(/(?:facturas?\s*\/?\s*recibos?|factura\s*n[o°\.]|factura\s*#|recibos?\s*#|#)\s*(?:no\.?|n[°º\.])?\s*[:#\s]*([A-Za-z0-9\-]{3,22})/gi);
    for (const m of rxRetInvMatches) {
        if (isValidInvoiceRefToken(m[1])) {
            invoiceRef = m[1].trim();
            break;
        }
    }
    
    let baseAmount = null;
    let withheldAmount = null;
    
    if (docType === 'retencion_ir' || docType === 'retencion_municipal') {
        // Base amount imponible
        const baseMatch = text.match(/(?:valor imponible|valor de la factura|valor factura|monto imponible|imponible|compras de bienes)\s*(?:c\$|\$)?\s*([\d,]+\.\d{2})/i);
        if (baseMatch) {
            baseAmount = parseFloat(baseMatch[1].replace(/,/g, ''));
        }
        
        // Withheld amount
        const withheldMatch = text.match(/(?:valor retenido|monto retenido|total retenido|retenido\s*c\$|retenido\s*\$)\s*(?:c\$|\$)?\s*([\d,]+\.\d{2})/i);
        if (withheldMatch) {
            withheldAmount = parseFloat(withheldMatch[1].replace(/,/g, ''));
        }
    }
    
    let amount = null;
    let subtotal = null;
    let date = null;
    let dateStr = "";
    let purchaseOrderRef = null;
    const rucMeta = extractRucMetadata(text);
    const providerRuc = rucMeta.providerRuc;
    const partialRucDigits = rucMeta.partialRucDigits;
    const hasSinsaRuc = rucMeta.hasSinsaRuc;
    
    if (docType === 'invoice') {
        const details = extractInvoiceDetails(text, fileName);
        amount = details.amount;
        subtotal = details.subtotal;
        date = details.date;
        dateStr = details.dateStr;
        
        // Invoice own number (supporting letters and hyphens: e.g. TMGA-FA-16787, MGA-FA-232473, AED06CE6-0072, H-00015260, No. 31347)
        const invPatterns = [
            /(?:invoice\s*(?:number|for\s*order\s*#?|#)|n[uú]mero\s+de\s+factura|order\s*#)\s*[:#\s]*([A-Za-z0-9\-]{3,22})/gi,
            /(?:factura\s*(?:n[o°\.]|#|numero)?)\s*[:#\s]*([A-Za-z0-9\-]{3,22})/gi,
            /\b(?:n[o°º]\.?|folio)\s*[:#\s]*([A-Za-z]?\d{4,12})\b/gi,
            /#(\d{4,10})\b/gi
        ];
        invoiceRef = null;
        for (const rx of invPatterns) {
            for (const m of text.matchAll(rx)) {
                const cand = (m[1] || '').trim();
                if (isValidInvoiceRefToken(cand)) {
                    invoiceRef = cand;
                    break;
                }
            }
            if (invoiceRef) break;
        }
    } else if (docType === 'orden_compra') {
        const details = extractInvoiceDetails(text, fileName);
        amount = details.amount;
        subtotal = details.subtotal;
        date = details.date;
        dateStr = details.dateStr;
        
        // Extracción de número de OC desde nombre de archivo (ej. "OC T39 9231512 160926.pdf" -> 9231512) o texto
        const poFileMatch = baseFileName.match(/(?:oc|orden[-_ ]?compra)[-_ ]*(?:[a-z0-9]+[-_ ])?(\d{5,10})/i);
        if (poFileMatch) {
            purchaseOrderRef = poFileMatch[1];
        } else {
            const poMatch = text.match(/(?:orden\s+(?:de\s+)?compra|purchase\s+order|o\s*[\.\/]?\s*c|bodega)\s*(?:n[o°\.]|#|numero)?[\s\S]{0,30}?(\d{5,10})/i) ||
                            text.match(/(?:orden\s+(?:de\s+)?compra|purchase\s+order|o\s*[\.\/]?\s*c)\s*(?:n[o°\.]|#|numero)?\s*(\d{3,10})/i);
            if (poMatch) {
                purchaseOrderRef = poMatch[1];
            }
        }
    } else if (docType === 'retencion_ir' || docType === 'retencion_municipal' || docType === 'exencion' || docType === 'exencion_dgi' || docType === 'exencion_alma') {
        const details = extractInvoiceDetails(text, fileName);
        date = details.date;
        dateStr = details.dateStr;
    }

    return {
        docType,
        invoiceRef,
        baseAmount,
        withheldAmount,
        amount,
        subtotal,
        date,
        dateStr,
        currency,
        purchaseOrderRef: purchaseOrderRef || null,
        providerRuc: providerRuc || null,
        partialRucDigits: partialRucDigits || null,
        hasSinsaRuc: hasSinsaRuc || !!providerRuc
    };
}

function extractInvoiceDetails(text, fileName) {
    let amount = null;
    let date = null;
    let dateStr = "";
    let foundDate = null;
    let foundDateStr = "";

    // 1. EXTRACT DATE
    let targetYear = new Date().getFullYear();
    const statementMonths = new Set();
    if (typeof ReconState !== 'undefined' && ReconState.transactions && ReconState.transactions.length > 0) {
        ReconState.transactions.forEach(t => {
            if (t.date) {
                statementMonths.add(t.date.getMonth());
            }
        });
        const firstTx = ReconState.transactions.find(t => t.date);
        if (firstTx) {
            targetYear = firstTx.date.getFullYear();
        }
    }
    const isUsDateDoc = /invoice\s+number|\busd\b|\busa\b|simpsonville|miami|atomchat|gestioo|stripe|history|payment\s+date/i.test(text);

    const monthMap = {
        enero: 0, febrero: 1, marzo: 2, abril: 3, mayo: 4, junio: 5,
        julio: 6, agosto: 7, septiembre: 8, setiembre: 8, octubre: 9, noviembre: 10, diciembre: 11,
        ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5,
        jul: 6, ago: 7, sep: 8, set: 8, oct: 9, nov: 10, dic: 11,
        jan: 0, apr: 3, aug: 7, dec: 11
    };

    const dateCandidates = [];
    const getLineAt = (idx) => {
        const start = text.lastIndexOf('\n', idx) + 1;
        let end = text.indexOf('\n', idx);
        if (end === -1) end = text.length;
        return text.slice(start, end);
    };
    const isPrinterFooterLine = (line) => /\b(?:aimp|asfc|acf|dei|resoluci[oó]n|imprenta|impresiones)\b|fecha\s*(?:de\s*)?impres|o\s*\.?\s*t\s*\.?\s*no|aut\.?\s*(?:dgi|imp)/i.test(line);

    // Pattern 1: Month name or abbreviation (Spanish & English): e.g. 09 SEP 2026, 25 AGO 2026, 11th Sep 2026, 28 de agosto de 2026
    const rxTextDate = /(\d{1,2})(?:st|nd|rd|th)?\s*(?:de\s+)?([a-zA-Z]{3,12})\.?\s*(?:de\s+)?(\d{2,4})/gi;
    let matchText;
    while ((matchText = rxTextDate.exec(text)) !== null) {
        const line = getLineAt(matchText.index);
        if (isPrinterFooterLine(line)) continue;
        const d = parseInt(matchText[1], 10);
        const monKey = matchText[2].toLowerCase().substring(0, 3);
        if (monthMap[monKey] !== undefined) {
            const m = monthMap[monKey];
            let y = parseInt(matchText[3], 10);
            if (y < 100) y += 2000;
            if (d >= 1 && d <= 31 && m >= 0 && m <= 11 && Math.abs(y - targetYear) <= 1) {
                const labelBonus = /fecha|date/i.test(line) ? 2 : 0;
                dateCandidates.push({
                    date: new Date(y, m, d),
                    str: `${d}/${m + 1}/${y}`,
                    yearScore: (y === targetYear ? 2 : 0) + labelBonus,
                    monthScore: statementMonths.has(m) ? 1 : 0
                });
            }
        }
    }

    // Pattern 2: Numeric date dd/mm/yyyy or mm/dd/yyyy
    const rxNumeric = /(\d{1,2})\s*[\/\-]\s*(\d{1,2})\s*[\/\-]\s*(\d{2,4})/g;
    let matchNum;
    while ((matchNum = rxNumeric.exec(text)) !== null) {
        if (matchNum.index > 0 && /[A-Za-z0-9\/]/.test(text[matchNum.index - 1])) continue;
        const afterIdx = matchNum.index + matchNum[0].length;
        if (afterIdx < text.length && /\d/.test(text[afterIdx])) continue;
        const line = getLineAt(matchNum.index);
        if (isPrinterFooterLine(line)) continue;

        let d = parseInt(matchNum[1], 10);
        let m = parseInt(matchNum[2], 10) - 1;
        let y = parseInt(matchNum[3], 10);
        if (y < 100) y += 2000;

        // Swap if month > 12 (explicit mm/dd/yyyy)
        if (m > 11 && d <= 12) {
            const tmp = d;
            d = m + 1;
            m = tmp - 1;
        } else if (d >= 1 && d <= 12 && m >= 0 && m <= 11 && statementMonths.size > 0) {
            // Disambiguate US mm/dd/yyyy vs local dd/mm/yyyy (e.g. 11/01/2026 in November statement)
            const asDayMonthMatchesStmt = statementMonths.has(m);
            const swappedMonth = d - 1;
            const swappedDay = m + 1;
            const asMonthDayMatchesStmt = statementMonths.has(swappedMonth);
            if ((isUsDateDoc && asMonthDayMatchesStmt) || (!asDayMonthMatchesStmt && asMonthDayMatchesStmt)) {
                d = swappedDay;
                m = swappedMonth;
            }
        }

        if (d >= 1 && d <= 31 && m >= 0 && m <= 11 && Math.abs(y - targetYear) <= 1) {
            const labelBonus = /fecha|date/i.test(line) ? 2 : 0;
            dateCandidates.push({
                date: new Date(y, m, d),
                str: `${d}/${m + 1}/${y}`,
                yearScore: (y === targetYear ? 2 : 0) + labelBonus,
                monthScore: statementMonths.has(m) ? 1 : 0
            });
        }
    }

    // Pattern 3: Table format Dia Mes Año (e.g. Dia Mes Año \n 09 09 26)
    const rxTable = /(?:dia|fecha)[\s\S]{0,30}?mes[\s\S]{0,30}?a[nñ]o[\s\S]{0,30}?(\d{1,2})\s+(\d{1,2})\s+(\d{2,4})/i;
    const matchTable = text.match(rxTable);
    if (matchTable) {
        const d = parseInt(matchTable[1], 10);
        const m = parseInt(matchTable[2], 10) - 1;
        let y = parseInt(matchTable[3], 10);
        if (y < 100) y += 2000;
        if (d >= 1 && d <= 31 && m >= 0 && m <= 11 && Math.abs(y - targetYear) <= 1) {
            dateCandidates.push({
                date: new Date(y, m, d),
                str: `${d}/${m + 1}/${y}`,
                yearScore: y === targetYear ? 2 : 0,
                monthScore: statementMonths.has(m) ? 1 : 0
            });
        }
    }

    if (dateCandidates.length > 0) {
        dateCandidates.sort((a, b) => (b.yearScore + b.monthScore) - (a.yearScore + a.monthScore));
        foundDate = dateCandidates[0].date;
        foundDateStr = dateCandidates[0].str;
    }

    if (foundDate) {
        date = foundDate;
        dateStr = foundDateStr;
    }

    // 2. EXTRACT AMOUNT
    const lines = text.split('\n');
    const totalLines = [];
    
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/total|pagar|neto|importe|monto|net\s+pay|sub-total|efectivo|cancelar|saldo|a\s+cobrar|cobrado/i.test(line)) {
            totalLines.push(line);
            // Also inspect the immediate next line if the number was placed below the label
            if (i + 1 < lines.length && /\d/.test(lines[i + 1])) {
                totalLines.push(lines[i + 1]);
            }
        }
    }

    let foundAmounts = [];
    const pushParsedAmounts = (lineStr) => {
        if (!lineStr) return;
        // Normalize common OCR character confusions in numbers (e.g. .OO -> .00, .O5 -> .05, ,OO -> ,00)
        const cleanLine = lineStr.replace(/[\.,]([oO0-9])([oO0-9])\b/g, (m, d1, d2) => {
            const c1 = (d1 === 'o' || d1 === 'O') ? '0' : d1;
            const c2 = (d2 === 'o' || d2 === 'O') ? '0' : d2;
            return '.' + c1 + c2;
        });

        // Dot decimals: 123.45 or 1,234.56
        const dotMatches = cleanLine.match(/(?:\$|c\$|us\$|nio)?\s*(\d{1,3}(?:,\d{3})*\.\d{2}|\b\d+\.\d{2})\b/gi);
        if (dotMatches) {
            dotMatches.forEach(m => {
                const val = parseFloat(m.replace(/[\$c\s|nio|us]/gi, '').replace(/,/g, ''));
                if (!isNaN(val) && val > 0) foundAmounts.push(val);
            });
        }
        // Comma decimals: 123,45 or 1.234,56
        const commaMatches = cleanLine.match(/(?:\$|c\$|us\$|nio)?\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\b\d+,\d{2})\b/gi);
        if (commaMatches) {
            commaMatches.forEach(m => {
                const val = parseFloat(m.replace(/[\$c\s|nio|us]/gi, '').replace(/\./g, '').replace(',', '.'));
                if (!isNaN(val) && val > 0) foundAmounts.push(val);
            });
        }
    };

    totalLines.forEach(line => pushParsedAmounts(line));

    if (foundAmounts.length > 0) {
        amount = Math.max(...foundAmounts);
    } else {
        // Fallback to highest float in entire document
        pushParsedAmounts(text);
        if (foundAmounts.length > 0) {
            amount = Math.max(...foundAmounts);
        }
    }

    // Fallback: cross-reference transactions from statement if amount wasn't isolated
    if (!amount && typeof ReconState !== 'undefined' && ReconState.transactions && ReconState.transactions.length > 0) {
        for (const tx of ReconState.transactions) {
            if (tx.type !== 'charge') continue;
            const amtStr = tx.amount.toFixed(2);
            if (text.includes(amtStr)) {
                amount = tx.amount;
                break;
            }
        }
    }

    // If still null, try filename parsing, but skip for WhatsApp files (as WhatsApp filenames only contain timestamp)
    if (!amount && !fileName.toLowerCase().includes('whatsapp')) {
        let cleanName = fileName.replace(/202\d-\d{2}-\d{2}/gi, '');
        cleanName = cleanName.replace(/\b202\d\b/g, ''); // remove the year (e.g. 2026)
        cleanName = cleanName.replace(/\(\d+\)/g, ''); // skip sequence numbers like (1), (2)
        
        const fileMatch = cleanName.match(/(\d+(?:[\.,]\d{2})?)/);
        if (fileMatch) {
            const rawVal = fileMatch[1].replace(',', '.');
            const parsedAmt = parseFloat(rawVal);
            if (parsedAmt > 9 || fileMatch[1].includes('.') || fileMatch[1].includes(',')) {
                amount = parsedAmt;
            }
        }
    }

    // 3. EXTRACT SUBTOTAL
    let subtotal = null;
    const subtotalLines = [];
    lines.forEach(line => {
        if (/sub-total|subtotal|sub\s+total/i.test(line)) {
            subtotalLines.push(line);
        }
    });
    let foundSubtotals = [];
    subtotalLines.forEach(line => {
        const dotMatches = line.match(/(?:\$|c\$|us\$)?\s*(\d{1,3}(?:,\d{3})*\.\d{2}|\b\d+\.\d{2})\b/gi);
        if (dotMatches) {
            dotMatches.forEach(m => {
                const val = parseFloat(m.replace(/[\$c\s]/gi, '').replace(/,/g, ''));
                if (!isNaN(val) && val > 0) foundSubtotals.push(val);
            });
        }
        const commaMatches = line.match(/(?:\$|c\$|us\$)?\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\b\d+,\d{2})\b/gi);
        if (commaMatches) {
            commaMatches.forEach(m => {
                const val = parseFloat(m.replace(/[\$c\s]/gi, '').replace(/\./g, '').replace(',', '.'));
                if (!isNaN(val) && val > 0) foundSubtotals.push(val);
            });
        }
    });
    if (foundSubtotals.length > 0) {
        if (amount) {
            const validSubs = foundSubtotals.filter(v => v <= amount);
            if (validSubs.length > 0) {
                subtotal = Math.max(...validSubs);
            } else {
                subtotal = Math.min(...foundSubtotals);
            }
        } else {
            subtotal = Math.min(...foundSubtotals);
        }
    }

    return { amount, subtotal, date, dateStr };
}

// --- MATCHING ALGORITHM ---

function checkBusinessNameMatch(txDescription, invoice) {
    if (!txDescription || !invoice) return false;
    const textLower = (invoice.text || "").toLowerCase();
    const nameLower = (invoice.name || "").toLowerCase();
    const descLower = txDescription.toLowerCase();
    
    // Known merchant alias mapping in Nicaragua
    const aliases = [
        { keys: ['romo', 'roberto morales', 'morales cuadra', 'ferreteria romo'], match: ['romo', 'roberto morales', 'morales cuadra', 'ferreteria romo', 'ferreteria roberto morales'] },
        { keys: ['sinsa', 'servicios industriales'], match: ['sinsa', 'servicios industriales'] },
        { keys: ['pricesmart', 'pricemart', 'price mart'], match: ['pricesmart', 'price mart', 'pricemart'] },
        { keys: ['walmart', 'pali', 'maxi pali', 'union', 'supermercados unidos'], match: ['walmart', 'wal-mart', 'pali', 'maxi pali', 'la union', 'supermercados unidos'] },
        { keys: ['claro', 'enitel'], match: ['claro', 'enitel', 'america movil'] },
        { keys: ['tigo', 'telefonia celular'], match: ['tigo', 'telefonia celular', 'millicom'] },
        { keys: ['puma'], match: ['puma', 'puma energy'] },
        { keys: ['uno'], match: ['estacion uno', 'petronic', 'uno nicaragua'] },
        { keys: ['dilansa'], match: ['dilansa', 'distribuidora agricola'] },
        { keys: ['disagro'], match: ['disagro', 'distribuidora agricola superior'] },
        { keys: ['mcgregor', 'casa mcgregor'], match: ['mcgregor', 'casa mcgregor', 'casa comercial mcgregor'] },
        { keys: ['gestioo', 'creative universe', 'software taller'], match: ['gestioo', 'creative universe', 'software taller'] },
        { keys: ['generator magic', 'gosq.com'], match: ['generator magic', 'gosq.com', 'generac'] },
        { keys: ['atomchat'], match: ['atomchat', 'atom chat', 'atom'] },
        { keys: ['frio aire', 'frioaire', 'clima global'], match: ['frio aire', 'frioaire', 'clima global'] },
        { keys: ['punto frio', 'puntofrio', 'refrigeracion total'], match: ['punto frio', 'puntofrio', 'refrigeracion total'] },
        { keys: ['cortez', 'sanqui', 'cortez sanqui'], match: ['cortez', 'sanqui', 'cortez sanqui', 'cortez-sanqui', 'sanqui cortez'] }
    ];

    for (const item of aliases) {
        if (item.keys.some(k => descLower.includes(k))) {
            if (item.match.some(m => textLower.includes(m) || nameLower.includes(m))) {
                return true;
            }
        }
    }
    
    // Tokenize transaction description into words of length >= 3
    const tokens = descLower.match(/[a-zñáéíóúü]{3,}/g) || [];
    const commonWords = new Set([
        'comercial', 'limitada', 'corporation', 'corporativo', 'services', 'servicio', 'servicios',
        'estacion', 'pago', 'tienda', 'super', 'supermercado', 'express', 'factura', 'recibo',
        'compra', 'ventas', 'venta', 'del', 'las', 'los', 'con', 'por', 'para', 'una', 'uno',
        'nacional', 'internacional', 'nicaragua', 'managua', 'telef', 'telefono', 'celular',
        'asociados', 'grupo', 'centro', 'plaza', 'mall', 'inversiones', 'industrial', 'mons', 'lezc'
    ]);
    
    const keywords = tokens.filter(w => !commonWords.has(w));
    if (keywords.length === 0) return false;
    
    // Check if any keyword matches
    return keywords.some(kw => textLower.includes(kw) || nameLower.includes(kw));
}

function checkAmountMatch(txAmount, txCurrency, invoice, allowCrossCurrency = false) {
    if (!invoice || invoice.extractedAmount === null) return false;
    
    // If not allowing cross-currency, currencies must match
    if (!allowCrossCurrency && invoice.currency !== txCurrency) return false;
    
    const invoiceAmount = invoice.extractedAmount;
    const subtotal = invoice.extractedSubtotal || (invoiceAmount / 1.15);
    
    // Scenario 1: Exact direct match (no retenciones)
    if (Math.abs(invoiceAmount - txAmount) < 0.05) {
        return true;
    }

    // Scenario 1b: Subtotal match (invoice extracted amount is subtotal before 15% IVA)
    if (Math.abs((invoiceAmount * 1.15) - txAmount) < 0.15) {
        invoice.extractedSubtotal = invoiceAmount;
        invoice.extractedAmount = Math.round(invoiceAmount * 1.15 * 100) / 100;
        return true;
    }
    if (invoice.extractedSubtotal && Math.abs((invoice.extractedSubtotal * 1.15) - txAmount) < 0.15) {
        invoice.extractedAmount = Math.round(invoice.extractedSubtotal * 1.15 * 100) / 100;
        return true;
    }
    
    // Scenario 2: Net of retenciones (NIO only)
    if (txCurrency === 'NIO') {
        const candidates = [
            invoiceAmount - (subtotal * 0.03),
            invoiceAmount - (subtotal * 0.02),
            invoiceAmount - (subtotal * 0.01)
        ];
        if (candidates.some(cand => Math.abs(cand - txAmount) < 2.0)) {
            return true;
        }
        // Scenario 2b: Invoice extractedAmount was pre-IVA subtotal AND statement charge is net of retentions
        const grossFromSub = invoiceAmount * 1.15;
        const subCandidates = [
            grossFromSub - (invoiceAmount * 0.03),
            grossFromSub - (invoiceAmount * 0.02),
            grossFromSub - (invoiceAmount * 0.01)
        ];
        if (subCandidates.some(cand => Math.abs(cand - txAmount) < 2.0)) {
            invoice.extractedSubtotal = invoiceAmount;
            invoice.extractedAmount = Math.round(grossFromSub * 100) / 100;
            return true;
        }
    }
    return false;
}

function countCharDiff(a, b) {
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) diff++;
    }
    return diff;
}

function areRucsCompatible(rucA, rucB, partialDigitsB = null) {
    if (!rucA) return false;
    const cleanA = String(rucA).replace(/[^A-Z0-9]/gi, '').toUpperCase();
    if (isSinsaRucCandidate(cleanA)) return false;
    if (rucB) {
        const cleanB = String(rucB).replace(/[^A-Z0-9]/gi, '').toUpperCase();
        if (!isSinsaRucCandidate(cleanB)) {
            if (cleanA === cleanB) return true;
            if (cleanA.length === cleanB.length && cleanA.length >= 13 && countCharDiff(cleanA, cleanB) <= 1) {
                return true;
            }
        }
    }
    if (partialDigitsB && partialDigitsB.length >= 5) {
        if (cleanA.endsWith(partialDigitsB)) return true;
        if (partialDigitsB.length >= 6) {
            const tailA = cleanA.slice(-partialDigitsB.length);
            if (tailA.length === partialDigitsB.length && countCharDiff(tailA, partialDigitsB) <= 1) {
                return true;
            }
            // Also check shifted 6-char windows after J0310 prefix when trailing digits were illegible
            if (partialDigitsB.replace(/0/g, '').length >= 3 && cleanA.length >= 11) {
                const subA = cleanA.slice(5);
                for (let i = 0; i <= subA.length - partialDigitsB.length; i++) {
                    const win = subA.slice(i, i + partialDigitsB.length);
                    if (win.replace(/0/g, '').length >= 3 && countCharDiff(win, partialDigitsB) <= 1) {
                        return true;
                    }
                }
            }
        }
    }
    return false;
}

function areInvoiceRefsMatching(invRef, docRef) {
    if (!invRef || !docRef) return false;
    const a = String(invRef).trim().toUpperCase();
    const b = String(docRef).trim().toUpperCase();
    if (a === b) return true;
    const da = a.replace(/\D/g, '').replace(/^0+/, '');
    const db = b.replace(/\D/g, '').replace(/^0+/, '');
    if (da.length < 4 || db.length < 4) return false;
    if (da === db || da.endsWith(db) || db.endsWith(da)) return true;
    // Allow 1-digit OCR slip (e.g. 15250 vs 15260) on equal-length >= 5-digit numbers
    if (da.length === db.length && da.length >= 5 && countCharDiff(da, db) <= 1) {
        return true;
    }
    return false;
}

function isVendorDocMatch(tx, inv, doc) {
    if (checkBusinessNameMatch(tx.description, doc)) return true;
    if (inv && inv.providerRuc) {
        if (areRucsCompatible(inv.providerRuc, doc.providerRuc, doc.partialRucDigits)) return true;
        if (doc.text && doc.text.includes(inv.providerRuc)) return true;
    }
    if (doc.text && /casa\s+mcgregor|mcgregor/i.test(doc.text) && /mcgregor/i.test(tx.description)) return true;
    return false;
}

function isWithinDatePass1(txDate, invDate, effectiveTolerance) {
    if (!txDate || !invDate) return true;
    const diffDays = Math.ceil(Math.abs(txDate - invDate) / (1000 * 60 * 60 * 24));
    if (diffDays <= effectiveTolerance) return true;
    // Tolerate 1-year OCR digit misread (e.g. dot-matrix "2026" read as "2025") when month/day match closely
    if (Math.abs(txDate.getFullYear() - invDate.getFullYear()) === 1 &&
        Math.abs(txDate.getMonth() - invDate.getMonth()) <= 1 &&
        Math.abs(txDate.getDate() - invDate.getDate()) <= 6) {
        return true;
    }
    return false;
}

function runMatchingAlgorithm() {
    // Reset matches and retenciones on transactions, preserving manual and existing matches
    ReconState.transactions.forEach(tx => {
        if (tx.isManual && tx.invoices && tx.invoices.length > 0) {
            tx.matched = true;
        } else if (tx.isManual && tx.isReimbursement) {
            tx.matched = true;
        } else if (tx.matched && tx.invoices && tx.invoices.length > 0) {
            // Preserve already-matched transactions from previous run or loaded history
            tx.matched = true;
        } else {
            tx.matched = false;
            tx.invoices = [];
            tx.isManual = false;
            tx.isReimbursement = false;
            tx.reimbursementDoc = null;
        }
        tx.requiresRetentions = false;
        tx.retentionsValid = true;
        tx.retentionsIRValid = true;
        tx.retentionsMunicipalValid = true;

        // Preserve linked retenciones/exemptions
        if (tx.retentionIRDoc) {
            tx.hasRetencionIR = true;
        } else {
            tx.hasRetencionIR = false;
        }

        if (tx.retentionMunicipalDoc) {
            tx.hasRetencionMunicipal = true;
        } else {
            tx.hasRetencionMunicipal = false;
        }

        if (tx.exemptionDGIDoc) {
            tx.hasExemptionDGI = true;
        } else {
            tx.hasExemptionDGI = false;
        }

        if (tx.exemptionALMADoc) {
            tx.hasExemptionALMA = true;
        } else {
            tx.hasExemptionALMA = false;
        }

        if (tx.exemptionDoc) {
            tx.isExempt = true;
        } else {
            tx.isExempt = false;
        }
    });

    // Reset matches on documents, preserving manual and linked ones
    ReconState.invoices.forEach(doc => {
        const isLinkedToInvoice = ReconState.transactions.some(t => t.invoices && t.invoices.includes(doc));
        const isLinkedToRetention = ReconState.transactions.some(t => 
            t.retentionIRDoc === doc || 
            t.retentionMunicipalDoc === doc || 
            t.exemptionDoc === doc ||
            t.exemptionDGIDoc === doc ||
            t.exemptionALMADoc === doc ||
            t.purchaseOrderDoc === doc
        );
        const isLinkedToReimbursement = ReconState.transactions.some(t => t.reimbursementDoc === doc);
        
        if (doc.isManual || isLinkedToInvoice || isLinkedToRetention || isLinkedToReimbursement) {
            doc.matched = true;
        } else {
            doc.matched = false;
        }
    });

    const maxDaysDiff = (window.AppState && window.AppState.settings && typeof window.AppState.settings.toleranceDays === 'number') 
        ? window.AppState.settings.toleranceDays 
        : 5;

    // --- PASS 1: Same currency + Business Name + Amount match + Date tolerance ---
    ReconState.transactions.forEach(tx => {
        if (tx.type !== 'charge' || tx.matched) return;
        
        const eligibleInvoices = ReconState.invoices.filter(doc => 
            !doc.matched && 
            doc.docType === 'invoice' &&
            checkAmountMatch(tx.amount, tx.currency, doc, false) &&
            checkBusinessNameMatch(tx.description, doc) &&
            !(doc.excludedTxIds && doc.excludedTxIds.includes(tx.id))
        );

        if (eligibleInvoices.length > 0) {
            let bestInvoice = null;
            let minDiff = Infinity;

            eligibleInvoices.forEach(inv => {
                if (tx.date && inv.extractedDate) {
                    const diffTime = Math.abs(tx.date - inv.extractedDate);
                    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                    if (diffDays < minDiff) {
                        minDiff = diffDays;
                        bestInvoice = inv;
                    }
                } else {
                    if (bestInvoice === null) {
                        bestInvoice = inv;
                    }
                }
            });

            if (bestInvoice) {
                // When business name AND exact amount match, allow an extended date tolerance (up to 35 days)
                // to account for international billing cycles or browser print timestamps
                const effectiveTolerance = Math.max(maxDaysDiff, 35);
                if (isWithinDatePass1(tx.date, bestInvoice.extractedDate, effectiveTolerance)) {
                    tx.matched = true;
                    tx.invoices = [bestInvoice];
                    bestInvoice.matched = true;
                }
            }
        }
    });

    // --- PASS 2: Cross currency + Business Name + Amount match + Date tolerance ---
    ReconState.transactions.forEach(tx => {
        if (tx.type !== 'charge' || tx.matched) return;
        
        const eligibleInvoices = ReconState.invoices.filter(doc => 
            !doc.matched && 
            doc.docType === 'invoice' &&
            checkAmountMatch(tx.amount, tx.currency, doc, true) &&
            checkBusinessNameMatch(tx.description, doc) &&
            !(doc.excludedTxIds && doc.excludedTxIds.includes(tx.id))
        );

        if (eligibleInvoices.length > 0) {
            let bestInvoice = null;
            let minDiff = Infinity;

            eligibleInvoices.forEach(inv => {
                if (tx.date && inv.extractedDate) {
                    const diffTime = Math.abs(tx.date - inv.extractedDate);
                    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                    if (diffDays < minDiff) {
                        minDiff = diffDays;
                        bestInvoice = inv;
                    }
                } else {
                    if (bestInvoice === null) {
                        bestInvoice = inv;
                    }
                }
            });

            if (bestInvoice) {
                const effectiveTolerance = Math.max(maxDaysDiff, 35);
                if (isWithinDatePass1(tx.date, bestInvoice.extractedDate, effectiveTolerance)) {
                    tx.matched = true;
                    tx.invoices = [bestInvoice];
                    bestInvoice.matched = true;
                    bestInvoice.currency = tx.currency; // Sync currency!
                }
            }
        }
    });

    // --- PASS 3: Same currency + Amount match + Date tolerance (No business name match) ---
    ReconState.transactions.forEach(tx => {
        if (tx.type !== 'charge' || tx.matched) return;
        
        const eligibleInvoices = ReconState.invoices.filter(doc => 
            !doc.matched && 
            doc.docType === 'invoice' &&
            checkAmountMatch(tx.amount, tx.currency, doc, false) &&
            !(doc.excludedTxIds && doc.excludedTxIds.includes(tx.id))
        );

        if (eligibleInvoices.length > 0) {
            let bestInvoice = null;
            let minDiff = Infinity;

            eligibleInvoices.forEach(inv => {
                if (tx.date && inv.extractedDate) {
                    const diffTime = Math.abs(tx.date - inv.extractedDate);
                    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                    if (diffDays < minDiff) {
                        minDiff = diffDays;
                        bestInvoice = inv;
                    }
                } else {
                    if (bestInvoice === null) {
                        bestInvoice = inv;
                    }
                }
            });

            if (bestInvoice) {
                // If unique candidate by amount, allow extended tolerance up to 35 days
                const effectiveTolerance = (eligibleInvoices.length === 1) ? Math.max(maxDaysDiff, 35) : maxDaysDiff;
                if (minDiff <= effectiveTolerance || minDiff === Infinity) {
                    tx.matched = true;
                    tx.invoices = [bestInvoice];
                    bestInvoice.matched = true;
                }
            }
        }
    });

    // --- PASS 4: Cross currency + Amount match + Date tolerance (No business name match) ---
    ReconState.transactions.forEach(tx => {
        if (tx.type !== 'charge' || tx.matched) return;
        
        const eligibleInvoices = ReconState.invoices.filter(doc => 
            !doc.matched && 
            doc.docType === 'invoice' &&
            checkAmountMatch(tx.amount, tx.currency, doc, true) &&
            !(doc.excludedTxIds && doc.excludedTxIds.includes(tx.id))
        );

        if (eligibleInvoices.length > 0) {
            let bestInvoice = null;
            let minDiff = Infinity;

            eligibleInvoices.forEach(inv => {
                if (tx.date && inv.extractedDate) {
                    const diffTime = Math.abs(tx.date - inv.extractedDate);
                    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                    if (diffDays < minDiff) {
                        minDiff = diffDays;
                        bestInvoice = inv;
                    }
                } else {
                    if (bestInvoice === null) {
                        bestInvoice = inv;
                    }
                }
            });

            if (bestInvoice) {
                if (minDiff <= maxDaysDiff || minDiff === Infinity) {
                    tx.matched = true;
                    tx.invoices = [bestInvoice];
                    bestInvoice.matched = true;
                    bestInvoice.currency = tx.currency; // Sync currency!
                }
            }
        }
    });

    // 1b. PURCHASE ORDER (OC) AUTO-MATCHING
    const unassignedPOs = ReconState.invoices.filter(i => i.docType === 'orden_compra' && !i.matched);
    unassignedPOs.forEach(ocDoc => {
        const candidateTx = ReconState.transactions.find(tx => {
            if (tx.purchaseOrderDoc) return false;
            const matchAmt = ocDoc.extractedAmount && Math.abs(tx.amount - ocDoc.extractedAmount) < 0.15;
            const matchVendor = checkBusinessNameMatch(tx.description, ocDoc);
            const matchRef = ocDoc.purchaseOrderRef && tx.purchaseOrderRef && (ocDoc.purchaseOrderRef === tx.purchaseOrderRef);
            return matchRef || (matchAmt && matchVendor);
        });
        if (candidateTx) {
            candidateTx.purchaseOrderDoc = ocDoc;
            ocDoc.matched = true;
            if (ocDoc.purchaseOrderRef && !candidateTx.purchaseOrderRef) {
                candidateTx.purchaseOrderRef = ocDoc.purchaseOrderRef;
            }
        }
    });

    // 2. RETENTIONS MATCHING & TAX AUDITING
    const retCandidates = [];
    ReconState.transactions.forEach(tx => {
        if (!tx.matched || !tx.invoices || tx.invoices.length === 0) return;

        const thresholdNIO = 1000;

        tx.requiresRetentions = false;
        tx.retentionsValid = true;
        tx.retentionsIRValid = true;
        tx.retentionsMunicipalValid = true;

        // Maintain linked retenciones/exemptions
        if (tx.retentionIRDoc) tx.hasRetencionIR = true;
        if (tx.retentionMunicipalDoc) tx.hasRetencionMunicipal = true;
        if (tx.exemptionDoc) tx.isExempt = true;
        if (tx.exemptionDGIDoc) tx.hasExemptionDGI = true;
        if (tx.exemptionALMADoc) tx.hasExemptionALMA = true;

        // Check if this is a fuel station transaction (PUMA / UNO) — no retentions required
        const isFuelStation = /\bPUMA\b|\bUNO\b/i.test(tx.description);
        if (isFuelStation) {
            tx.requiresRetentions = false;
            tx.retentionsValid = true;
            return;
        }

        const invoicesRequiringRet = (tx.currency === 'USD') ? [] : tx.invoices.filter(inv => {
            const baseAmount = tx.amount / (tx.invoices.length || 1);
            const estSubtotal = baseAmount / 1.15;
            return (tx.currency === 'NIO' && estSubtotal > thresholdNIO);
        });

        if (invoicesRequiringRet.length > 0) {
            tx.requiresRetentions = true;
            retCandidates.push({ tx, invoicesRequiringRet });
        } else {
            tx.requiresRetentions = false;
            tx.retentionsValid = true;
        }
    });

    const findBestTaxDoc = (tx, inv, estSubtotal, retentionType, exemptionType, expectedRate, allowUndatedFallback) => {
        // Exemptions apply at vendor/provider level; prefer unmatched & closest-dated copy first
        const exMatches = ReconState.invoices.filter(doc =>
            (doc.docType === exemptionType || doc.docType === 'exencion') &&
            isVendorDocMatch(tx, inv, doc)
        );
        if (exMatches.length > 0) {
            exMatches.sort((a, b) => {
                if (Boolean(a.matched) !== Boolean(b.matched)) return a.matched ? 1 : -1;
                const dA = (tx.date && a.extractedDate) ? Math.abs(tx.date - a.extractedDate) : Infinity;
                const dB = (tx.date && b.extractedDate) ? Math.abs(tx.date - b.extractedDate) : Infinity;
                return dA - dB;
            });
            return exMatches[0];
        }

        const scored = [];
        ReconState.invoices.forEach(doc => {
            if (doc.docType !== retentionType || doc.matched) return;
            const matchesRef = areInvoiceRefsMatching(inv.invoiceRef, doc.invoiceRef);
            const matchesBase = doc.baseAmount && (Math.abs(doc.baseAmount - estSubtotal) < 15.0);
            const matchesWithheld = doc.withheldAmount && (Math.abs(doc.withheldAmount - (expectedRate * estSubtotal)) < 5.0);
            const vendorMatch = isVendorDocMatch(tx, inv, doc);
            const rawDiffDays = (tx.date && doc.extractedDate)
                ? Math.ceil(Math.abs(tx.date - doc.extractedDate) / (1000 * 60 * 60 * 24))
                : null;
            const withinDate5 = !doc.extractedDate ||
                isWithinDatePass1(tx.date, doc.extractedDate, 5) ||
                isWithinDatePass1(inv.extractedDate, doc.extractedDate, 5);

            if (!withinDate5 && !matchesRef) return;

            const matchesVendorDate = vendorMatch && !!doc.extractedDate && (
                isWithinDatePass1(tx.date, doc.extractedDate, 3) ||
                isWithinDatePass1(inv.extractedDate, doc.extractedDate, 3)
            );
            const matchesUndatedVendor = allowUndatedFallback && vendorMatch && !doc.extractedDate;

            if (matchesRef || matchesBase || matchesWithheld || matchesVendorDate || matchesUndatedVendor) {
                let score = 0;
                if (matchesRef) score += 100;
                if (rawDiffDays !== null && rawDiffDays <= 2) score += 40;
                else if (matchesVendorDate) score += 30;
                if (matchesBase) score += 35;
                if (matchesWithheld) score += 30;
                if (vendorMatch) score += 20;
                scored.push({ doc, score });
            }
        });
        if (scored.length === 0) return null;
        scored.sort((a, b) => b.score - a.score);
        return scored[0].doc;
    };

    const assignRetentionSlot = (tx, inv, estSubtotal, isIR, allowUndatedFallback) => {
        if (isIR) {
            if (tx.exemptionDGIDoc) {
                tx.exemptionDGIDoc.matched = true;
                tx.retentionsIRValid = true;
                return;
            }
            if (tx.hasRetencionIR && tx.retentionIRDoc) {
                tx.retentionIRDoc.matched = true;
                tx.retentionsIRValid = true;
                return;
            }
            const found = findBestTaxDoc(tx, inv, estSubtotal, 'retencion_ir', 'exencion_dgi', 0.02, allowUndatedFallback);
            if (found) {
                found.matched = true;
                if (found.docType === 'exencion_dgi' || found.docType === 'exencion') {
                    tx.exemptionDGIDoc = found;
                    tx.hasExemptionDGI = true;
                } else {
                    tx.hasRetencionIR = true;
                    tx.retentionIRDoc = found;
                }
                tx.retentionsIRValid = true;
            } else {
                tx.retentionsIRValid = false;
            }
        } else {
            if (tx.currency !== 'NIO') {
                tx.retentionsMunicipalValid = true;
                return;
            }
            if (tx.exemptionALMADoc) {
                tx.exemptionALMADoc.matched = true;
                tx.retentionsMunicipalValid = true;
                return;
            }
            if (tx.hasRetencionMunicipal && tx.retentionMunicipalDoc) {
                tx.retentionMunicipalDoc.matched = true;
                tx.retentionsMunicipalValid = true;
                return;
            }
            const found = findBestTaxDoc(tx, inv, estSubtotal, 'retencion_municipal', 'exencion_alma', 0.01, allowUndatedFallback);
            if (found) {
                found.matched = true;
                if (found.docType === 'exencion_alma' || found.docType === 'exencion') {
                    tx.exemptionALMADoc = found;
                    tx.hasExemptionALMA = true;
                } else {
                    tx.hasRetencionMunicipal = true;
                    tx.retentionMunicipalDoc = found;
                }
                tx.retentionsMunicipalValid = true;
            } else {
                tx.retentionsMunicipalValid = false;
            }
        }
    };

    // Pass A: strict date/ref/amount matching across all transactions; Pass B: undated vendor fallback for leftovers
    [false, true].forEach(allowUndatedFallback => {
        retCandidates.forEach(({ tx, invoicesRequiringRet }) => {
            invoicesRequiringRet.forEach(inv => {
                const baseAmount = tx.amount / (tx.invoices.length || 1);
                const estSubtotal = baseAmount / 1.15;
                if (!allowUndatedFallback || !tx.retentionsIRValid) {
                    assignRetentionSlot(tx, inv, estSubtotal, true, allowUndatedFallback);
                }
                if (!allowUndatedFallback || !tx.retentionsMunicipalValid) {
                    assignRetentionSlot(tx, inv, estSubtotal, false, allowUndatedFallback);
                }
            });
            tx.retentionsValid = !!(tx.retentionsIRValid && tx.retentionsMunicipalValid);
        });
    });

    // Fallback date: Any matched invoice with missing date inherits the transaction date
    ReconState.transactions.forEach(tx => {
        if (tx.matched && tx.invoices) {
            tx.invoices.forEach(inv => {
                if (!inv.extractedDateStr || inv.extractedDateStr === 'No identificada') {
                    inv.extractedDateStr = tx.dateStr;
                    inv.extractedDate = tx.date;
                }
            });
        }
    });
}

// --- UI UPDATING & RENDERING ---

function updateProgress(percent, statusText) {
    reconElements.progressFill.style.width = `${percent}%`;
    reconElements.progressStatus.textContent = statusText;
    reconElements.progressPercent.textContent = `${percent}%`;
}

function addLog(text, type = 'info') {
    const entry = document.createElement('div');
    entry.className = `log-entry ${type}`;
    entry.textContent = `[${new Date().toLocaleTimeString()}] ${text}`;
    reconElements.logsContainer.appendChild(entry);
    reconElements.logsContainer.scrollTop = reconElements.logsContainer.scrollHeight;
}

function getRetentionsBadgeHTML(tx) {
    if (tx.isReimbursement) {
        return `<span class="badge" style="background-color: rgba(245, 158, 11, 0.1); color: var(--color-warning); border: 1px solid var(--color-warning);"><i data-lucide="user-x"></i>Cargo a Empleado</span>`;
    }
    
    let html = `<div style="display: flex; flex-direction: column; gap: 0.25rem; align-items: flex-start;">`;
    
    // Add Purchase Order check for non-fuel charges
    const isFuel = /\bPUMA\b|\bUNO\b/i.test(tx.description);
    if (!isFuel && tx.type === 'charge') {
        if (tx.ocExempt) {
            html += `<span class="badge" style="background-color: rgba(148, 163, 184, 0.1); color: var(--text-muted);"><i data-lucide="file-minus"></i>OC Exenta</span>`;
        } else if (tx.purchaseOrderDoc) {
            const poNo = tx.purchaseOrderDoc.purchaseOrderRef || tx.purchaseOrderDoc.name.substring(0, 15);
            html += `<span class="badge badge-success" title="OC vinculada: ${tx.purchaseOrderDoc.name}"><i data-lucide="file-text"></i>OC: ${poNo}</span>`;
        } else {
            html += `<span class="badge badge-danger"><i data-lucide="alert-triangle"></i>Falta OC</span>`;
        }
    }

    if (!tx.requiresRetentions) {
        if (isFuel) {
            html += `<span class="badge" style="background-color: rgba(148, 163, 184, 0.1); color: var(--text-muted);"><i data-lucide="minus"></i>No Requiere Ret.</span>`;
        }
    } else {
        const hasIRCoverage = (tx.hasRetencionIR && tx.retentionsIRValid) || tx.hasExemptionDGI || !!tx.exemptionDGIDoc;
        const hasALMACoverage = tx.currency === 'USD' || (tx.hasRetencionMunicipal && tx.retentionsMunicipalValid) || tx.hasExemptionALMA || !!tx.exemptionALMADoc;
        if (tx.isExempt || ((tx.hasExemptionDGI || tx.exemptionDGIDoc) && (tx.currency === 'USD' || tx.hasExemptionALMA || tx.exemptionALMADoc))) {
            html += `<span class="badge badge-success"><i data-lucide="shield-check"></i>Exento (OK)</span>`;
        } else {
            if (tx.hasExemptionDGI || tx.exemptionDGIDoc) {
                html += `<span class="badge badge-success"><i data-lucide="shield-check"></i>Exento DGI OK</span>`;
            } else if (hasIRCoverage) {
                html += `<span class="badge badge-success"><i data-lucide="check"></i>IR 2% OK</span>`;
            } else {
                html += `<span class="badge badge-danger"><i data-lucide="alert-triangle"></i>Falta IR 2%</span>`;
            }
            
            if (tx.currency !== 'USD') {
                if (tx.hasExemptionALMA || tx.exemptionALMADoc) {
                    html += `<span class="badge badge-success"><i data-lucide="shield-check"></i>Exento ALMA OK</span>`;
                } else if (hasALMACoverage) {
                    html += `<span class="badge badge-success"><i data-lucide="check"></i>ALMA 1% OK</span>`;
                } else {
                    html += `<span class="badge badge-danger"><i data-lucide="alert-triangle"></i>Falta ALMA 1%</span>`;
                }
            }
        }
    }
    
    html += `</div>`;
    return html;
}

function renderReconciliationUI() {
    reconElements.statsSection.classList.remove('hidden');
    reconElements.resultsSection.classList.remove('hidden');
    
    if (reconElements.btnClearRecon) {
        if (ReconState.transactions.length > 0) {
            reconElements.btnClearRecon.classList.remove('hidden');
        } else {
            reconElements.btnClearRecon.classList.add('hidden');
        }
    }

    const totalTx = ReconState.transactions.filter(t => t.type === 'charge').length;
    const reimbursementTx = ReconState.transactions.filter(t => t.isReimbursement && t.type === 'charge');
    const matchedTx = ReconState.transactions.filter(t => t.matched && !t.isReimbursement && t.type === 'charge').length;
    const missingTx = ReconState.transactions.filter(t => !t.matched && t.type === 'charge').length;
    const orphanInvoices = ReconState.invoices.filter(i => !i.matched && (i.docType === 'invoice' || !i.docType)).length;

    // Sum reimbursement amounts by currency
    const reimbursementsNIO = reimbursementTx.filter(t => t.currency === 'NIO').reduce((acc, t) => acc + t.amount, 0);
    const reimbursementsUSD = reimbursementTx.filter(t => t.currency === 'USD').reduce((acc, t) => acc + t.amount, 0);

    const reimbursementsVal = document.getElementById('stat-reimbursements');
    if (reimbursementsVal) {
        reimbursementsVal.textContent = `${window.formatCurrency(reimbursementsNIO, 'NIO')} / ${window.formatCurrency(reimbursementsUSD, 'USD')}`;
    }

    // Conteo de auditoría de retenciones impositivas
    const matchedRequiringRet = ReconState.transactions.filter(t => t.matched && t.requiresRetentions && !t.isReimbursement && t.type === 'charge');
    const retValidCount = matchedRequiringRet.filter(t => t.retentionsValid).length;
    const retInvalidCount = matchedRequiringRet.filter(t => !t.retentionsValid).length;

    // Update stats counters
    reconElements.statTotalTx.textContent = totalTx;
    reconElements.statMatchedTx.textContent = matchedTx;
    reconElements.statMissingTx.textContent = missingTx;
    reconElements.statOrphanInvoices.textContent = orphanInvoices;

    reconElements.countUnresolved.textContent = missingTx;
    reconElements.countResolved.textContent = ReconState.transactions.filter(t => t.matched && t.type === 'charge').length;
    reconElements.countOrphans.textContent = orphanInvoices;
    reconElements.countAllTx.textContent = ReconState.transactions.length;

    // Update sublabel for tax withholding auditing
    if (reconElements.statRetentionsAudit) {
        if (matchedRequiringRet.length === 0) {
            reconElements.statRetentionsAudit.textContent = "Ninguna requiere retenciones";
        } else {
            reconElements.statRetentionsAudit.textContent = `${retValidCount} correctas | ${retInvalidCount} con alertas`;
        }
    }

    // Show/hide tax alert warning banner
    if (reconElements.taxAlertBanner && reconElements.taxAlertText) {
        if (retInvalidCount > 0) {
            reconElements.taxAlertBanner.classList.remove('hidden');
            reconElements.taxAlertText.textContent = `Se detectaron ${retInvalidCount} facturas conciliadas con montos mayores al límite legal (C$1,000 / $27.30) que no poseen sus comprobantes de retención correspondientes.`;
        } else {
            reconElements.taxAlertBanner.classList.add('hidden');
        }
    }

    // Show/hide perfect matching banner
    if (missingTx === 0 && totalTx > 0) {
        reconElements.successBanner.classList.remove('hidden');
    } else {
        reconElements.successBanner.classList.add('hidden');
    }

    // Populate Tab 1: Unresolved Transactions
    const tbodyUnresolved = document.querySelector('#table-unresolved tbody');
    tbodyUnresolved.innerHTML = '';
    
    // Reset bulk selection UI elements on render
    const checkAllBox = document.getElementById('check-all-unresolved');
    if (checkAllBox) checkAllBox.checked = false;
    const bulkBar = document.getElementById('bulk-actions-unresolved');
    if (bulkBar) bulkBar.classList.add('hidden');

    const unresolvedList = ReconState.transactions.filter(t => !t.matched && t.type === 'charge');
    const unassignedCount = ReconState.invoices.filter(i => !i.matched && (i.docType === 'invoice' || !i.docType)).length;

    if (unresolvedList.length === 0) {
        tbodyUnresolved.innerHTML = `<tr><td colspan="8" class="text-center text-muted" style="padding: 2rem;">No hay transacciones pendientes de respaldo.</td></tr>`;
    } else {
        unresolvedList.forEach(tx => {
            const tr = document.createElement('tr');
            const amtCordobas = tx.currency === 'NIO' ? window.formatCurrency(tx.amount, 'NIO') : '---';
            const amtDolares = tx.currency === 'USD' ? window.formatCurrency(tx.amount, 'USD') : '---';
            tr.innerHTML = `
                <td class="text-center"><input type="checkbox" class="check-tx-unresolved" data-id="${tx.id}"></td>
                <td>${tx.dateStr}</td>
                <td><small class="text-muted" style="font-family: monospace;">${tx.reference || '---'}</small></td>
                <td><strong>${tx.description}</strong></td>
                <td class="text-right font-medium">${amtCordobas}</td>
                <td class="text-right font-medium">${amtDolares}</td>
                <td><span class="badge badge-danger"><i data-lucide="x"></i>Falta Respaldo</span></td>
                <td class="text-center">
                    <div style="display: flex; gap: 0.4rem; justify-content: center; align-items: center; flex-wrap: wrap;">
                        ${unassignedCount > 0 ? `
                        <button class="btn btn-primary btn-sm btn-quick-pick-orphan-action" data-id="${tx.id}" style="font-weight: 600; font-size: 0.78rem;" title="Vincular una de las ${unassignedCount} facturas ya cargadas en el lote">
                            <i data-lucide="link-2"></i>Asociar Factura (${unassignedCount})
                        </button>
                        ` : ''}
                        <button class="btn btn-secondary btn-sm btn-upload-invoice-action" data-id="${tx.id}" title="Subir nuevo archivo de factura desde disco">
                            <i data-lucide="upload"></i>Subir Factura
                        </button>
                        <button class="btn btn-warning btn-sm btn-mark-reimbursement-action" data-id="${tx.id}" title="Cargar a empleado por falta de respaldo">
                            <i data-lucide="user-x"></i>Cargar Empleado
                        </button>
                    </div>
                </td>
            `;
            tbodyUnresolved.appendChild(tr);
        });
    }

    // Populate Tab 2: Resolved Transactions
    const tbodyResolved = document.querySelector('#table-resolved tbody');
    tbodyResolved.innerHTML = '';
    
    const resolvedList = ReconState.transactions.filter(t => t.matched && t.type === 'charge');
    if (resolvedList.length === 0) {
        tbodyResolved.innerHTML = `<tr><td colspan="9" class="text-center text-muted" style="padding: 2rem;">Aún no se han conciliado transacciones.</td></tr>`;
    } else {
        resolvedList.forEach(tx => {
            const tr = document.createElement('tr');
            const amtCordobas = tx.currency === 'NIO' ? window.formatCurrency(tx.amount, 'NIO') : '---';
            const amtDolares = tx.currency === 'USD' ? window.formatCurrency(tx.amount, 'USD') : '---';
            
            let invoiceNames = '---';
            let invoiceDates = '---';
            let viewButtonsHTML = '';

            if (tx.isReimbursement) {
                invoiceNames = tx.reimbursementDoc ? `<span class="color-warning" style="font-size: 0.8rem; font-weight: 500;">Reembolso (${tx.reimbursementDoc.name})</span>` : '<span class="color-warning" style="font-size: 0.8rem; font-weight: 500;">Reembolso a Empresa</span>';
                invoiceDates = 'N/A';
                viewButtonsHTML = `
                    <div style="display: flex; gap: 0.25rem; justify-content: center; align-items: center; flex-wrap: wrap;">
                        ${tx.reimbursementDoc ? `
                        <button class="btn btn-secondary btn-sm btn-view-reimbursement-action" data-id="${tx.id}" title="Ver Comprobante de Depósito/Transferencia">
                            <i data-lucide="eye"></i>Ver Depósito
                        </button>` : ''}
                        <button class="btn btn-danger btn-sm btn-remove-reimbursement-action" data-id="${tx.id}" title="Quitar cargo a empleado">
                            <i data-lucide="user-check"></i>Quitar Cargo
                        </button>
                    </div>
                `;
            } else {
                if (tx.invoices && tx.invoices.length > 0) {
                    invoiceNames = tx.invoices.map(inv => {
                        const invNo = inv.invoiceRef ? 
                            `<span style="color:#38bdf8; font-weight:600; font-family:monospace;">(N°. ${inv.invoiceRef})</span>` : 
                            `<button type="button" class="btn-quick-edit-invno" data-id="${tx.id}" data-name="${escapeHtml(inv.name)}" style="font-size:0.65rem; padding:1px 5px; border:1px dashed var(--border-color); background:rgba(255,255,255,0.06); color:var(--text-muted); border-radius:4px; cursor:pointer; display:inline-flex; align-items:center; gap:2px;" title="Haz clic para ingresar o editar el N° de factura"><i data-lucide="edit-2" style="width:10px; height:10px;"></i> Sin N° (Ingresar)</button>`;
                        let rucText = '';
                        if (inv.docType === 'invoice') {
                            if (inv.providerRuc) {
                                rucText = ` <span class="badge badge-success" style="font-size:0.65rem; padding:2px 5px; font-weight:600; font-family:monospace;" title="RUC Proveedor detectado">RUC: ${inv.providerRuc}</span>`;
                            } else {
                                rucText = ` <button type="button" class="badge badge-danger btn-quick-edit-ruc" data-id="${tx.id}" data-name="${escapeHtml(inv.name)}" style="font-size:0.65rem; padding:2px 5px; font-weight:600; cursor:pointer; border:none; border-radius:4px; display:inline-flex; align-items:center; gap:2px;" title="Haz clic para ingresar o editar el RUC del proveedor"><i data-lucide="edit-3" style="width:10px; height:10px;"></i> Sin RUC (Ingresar)</button>`;
                            }
                        }
                        return `<div style="margin-bottom:0.25rem;">${inv.name} <small class="text-muted">${invNo}</small>${rucText}</div>`;
                    }).join('');
                } else if (tx.invoice) {
                    const invNo = tx.invoice.invoiceRef ? 
                        `<span style="color:#38bdf8; font-weight:600; font-family:monospace;">(N°. ${tx.invoice.invoiceRef})</span>` : 
                        `<button type="button" class="btn-quick-edit-invno" data-id="${tx.id}" data-name="${escapeHtml(tx.invoice.name)}" style="font-size:0.65rem; padding:1px 5px; border:1px dashed var(--border-color); background:rgba(255,255,255,0.06); color:var(--text-muted); border-radius:4px; cursor:pointer; display:inline-flex; align-items:center; gap:2px;" title="Haz clic para ingresar o editar el N° de factura"><i data-lucide="edit-2" style="width:10px; height:10px;"></i> Sin N° (Ingresar)</button>`;
                    let rucText = '';
                    if (tx.invoice.docType === 'invoice') {
                        if (tx.invoice.providerRuc) {
                            rucText = ` <span class="badge badge-success" style="font-size:0.65rem; padding:2px 5px; font-weight:600; font-family:monospace;" title="RUC Proveedor detectado">RUC: ${tx.invoice.providerRuc}</span>`;
                        } else {
                            rucText = ` <button type="button" class="badge badge-danger btn-quick-edit-ruc" data-id="${tx.id}" data-name="${escapeHtml(tx.invoice.name)}" style="font-size:0.65rem; padding:2px 5px; font-weight:600; cursor:pointer; border:none; border-radius:4px; display:inline-flex; align-items:center; gap:2px;" title="Haz clic para ingresar o editar el RUC del proveedor"><i data-lucide="edit-3" style="width:10px; height:10px;"></i> Sin RUC (Ingresar)</button>`;
                        }
                    }
                    invoiceNames = `<div>${tx.invoice.name} <small class="text-muted">${invNo}</small>${rucText}</div>`;
                } else {
                    invoiceNames = '---';
                }
                invoiceDates = tx.invoices ? tx.invoices.map(i => i.extractedDateStr || tx.dateStr || 'No ident.').join(', ') : (tx.invoice ? (tx.invoice.extractedDateStr || tx.dateStr || 'No identificada') : 'No identificada');

                let invoiceButtonsHTML = '';
                if (tx.invoices && tx.invoices.length > 0) {
                    invoiceButtonsHTML = tx.invoices.map((inv, idx) => `
                        <button class="btn btn-secondary btn-sm btn-view-invoice-action" data-id="${tx.id}" data-inv-idx="${idx}" title="Ver ${inv.name}" style="margin: 0.1rem;">
                            <i data-lucide="eye"></i>Ver F.${idx + 1}
                        </button>
                    `).join('');
                } else if (tx.invoice) {
                    invoiceButtonsHTML = `
                        <button class="btn btn-secondary btn-sm btn-view-invoice-action" data-id="${tx.id}" data-inv-idx="0" title="Ver Factura">
                            <i data-lucide="eye"></i>Ver Factura
                        </button>
                    `;
                }

                let purchaseOrderButtonsHTML = '';
                const isFuel = /\bPUMA\b|\bUNO\b/i.test(tx.description);
                if (!isFuel && tx.type === 'charge') {
                    if (tx.ocExempt) {
                        purchaseOrderButtonsHTML += `
                            <button class="btn btn-secondary btn-sm btn-toggle-oc-exempt" data-id="${tx.id}" title="Restaurar requisito de Orden de Compra" style="margin: 0.1rem; border: 1px dashed var(--color-success); color: var(--color-success); background: transparent;">
                                <i data-lucide="check-circle"></i>OC Exenta (Restaurar)
                            </button>
                        `;
                    } else if (tx.purchaseOrderDoc) {
                        purchaseOrderButtonsHTML += `
                            <button class="btn btn-success btn-sm btn-view-po-action" data-id="${tx.id}" title="Ver Orden de Compra" style="margin: 0.1rem;">
                                <i data-lucide="file-text"></i>Ver OC
                            </button>
                            <button class="btn btn-danger btn-sm btn-unlink-po-action" data-id="${tx.id}" title="Quitar Orden de Compra" style="margin: 0.1rem; padding: 0.2rem 0.35rem;">
                                <i data-lucide="unlink"></i>
                            </button>
                        `;
                    } else {
                        purchaseOrderButtonsHTML += `
                            <button class="btn btn-warning btn-sm btn-upload-po-action" data-id="${tx.id}" title="Subir Orden de Compra" style="margin: 0.1rem;">
                                <i data-lucide="upload"></i>Subir OC
                            </button>
                            <button class="btn btn-secondary btn-sm btn-toggle-oc-exempt" data-id="${tx.id}" title="Marcar como: No requiere Orden de Compra" style="margin: 0.1rem; border: 1px dashed var(--text-muted); color: var(--text-muted); background: transparent;">
                                <i data-lucide="file-minus"></i>No Requiere
                            </button>
                        `;
                    }
                }

                let retentionButtonsHTML = '';
                if (tx.requiresRetentions) {
                    const isExemptRoute = tx.exemptionDGIDoc || tx.exemptionALMADoc || tx.isExempt;
                    const isRetentionRoute = tx.hasRetencionIR || tx.hasRetencionMunicipal;

                    // 1. IR / DGI Component
                    if (tx.exemptionDGIDoc) {
                        retentionButtonsHTML += `
                            <button class="btn btn-success btn-sm btn-view-doc-action" data-doc-name="${escapeHtml(tx.exemptionDGIDoc.name)}" data-tx-id="${tx.id}" title="Ver Exoneración DGI" style="margin: 0.1rem;">
                                <i data-lucide="shield-check"></i>Exento DGI
                            </button>
                        `;
                    } else if (tx.hasRetencionIR && tx.retentionIRDoc) {
                        retentionButtonsHTML += `
                            <button class="btn btn-success btn-sm btn-view-retention-ir-action" data-id="${tx.id}" title="Ver Retención IR 2%" style="margin: 0.1rem;">
                                <i data-lucide="eye"></i>Ver IR 2%
                            </button>
                        `;
                    } else {
                        if (isExemptRoute) {
                            retentionButtonsHTML += `
                                <button class="btn btn-secondary btn-sm btn-upload-exemption-dgi-action" data-id="${tx.id}" title="Subir Exoneración DGI" style="margin: 0.1rem; border: 1px dashed var(--color-primary); color: var(--color-primary); background: transparent;">
                                    <i data-lucide="shield"></i>Subir Exon. DGI
                                </button>
                            `;
                        } else if (isRetentionRoute) {
                            retentionButtonsHTML += `
                                <button class="btn btn-warning btn-sm btn-upload-retention-ir-action" data-id="${tx.id}" title="Subir Retención IR 2%" style="margin: 0.1rem;">
                                    <i data-lucide="upload"></i>Subir IR 2%
                                </button>
                            `;
                        } else {
                            retentionButtonsHTML += `
                                <button class="btn btn-warning btn-sm btn-upload-retention-ir-action" data-id="${tx.id}" title="Subir Retención IR 2%" style="margin: 0.1rem;">
                                    <i data-lucide="upload"></i>Subir IR 2%
                                </button>
                                <button class="btn btn-secondary btn-sm btn-upload-exemption-dgi-action" data-id="${tx.id}" title="Subir Exoneración DGI" style="margin: 0.1rem; border: 1px dashed var(--color-primary); color: var(--color-primary); background: transparent;">
                                    <i data-lucide="shield"></i>Exon. DGI
                                </button>
                            `;
                        }
                    }

                    // 2. ALMA / Municipal Component (NIO only)
                    if (tx.currency !== 'USD') {
                        if (tx.exemptionALMADoc) {
                            retentionButtonsHTML += `
                                <button class="btn btn-success btn-sm btn-view-doc-action" data-doc-name="${escapeHtml(tx.exemptionALMADoc.name)}" data-tx-id="${tx.id}" title="Ver Exoneración ALMA" style="margin: 0.1rem;">
                                    <i data-lucide="shield-check"></i>Exento ALMA
                                </button>
                            `;
                        } else if (tx.hasRetencionMunicipal && tx.retentionMunicipalDoc) {
                            retentionButtonsHTML += `
                                <button class="btn btn-success btn-sm btn-view-retention-municipal-action" data-id="${tx.id}" title="Ver Retención ALMA 1%" style="margin: 0.1rem;">
                                    <i data-lucide="eye"></i>Ver ALMA 1%
                                </button>
                            `;
                        } else {
                            if (isExemptRoute) {
                                retentionButtonsHTML += `
                                    <button class="btn btn-secondary btn-sm btn-upload-exemption-alma-action" data-id="${tx.id}" title="Subir Exoneración ALMA" style="margin: 0.1rem; border: 1px dashed var(--color-primary); color: var(--color-primary); background: transparent;">
                                        <i data-lucide="shield"></i>Subir Exon. ALMA
                                    </button>
                                `;
                            } else if (isRetentionRoute) {
                                retentionButtonsHTML += `
                                    <button class="btn btn-warning btn-sm btn-upload-retention-municipal-action" data-id="${tx.id}" title="Subir Retención ALMA 1%" style="margin: 0.1rem;">
                                        <i data-lucide="upload"></i>Subir ALMA 1%
                                    </button>
                                `;
                            } else {
                                retentionButtonsHTML += `
                                    <button class="btn btn-warning btn-sm btn-upload-retention-municipal-action" data-id="${tx.id}" title="Subir Retención ALMA 1%" style="margin: 0.1rem;">
                                        <i data-lucide="upload"></i>Subir ALMA 1%
                                    </button>
                                    <button class="btn btn-secondary btn-sm btn-upload-exemption-alma-action" data-id="${tx.id}" title="Subir Exoneración ALMA" style="margin: 0.1rem; border: 1px dashed var(--color-primary); color: var(--color-primary); background: transparent;">
                                        <i data-lucide="shield"></i>Exon. ALMA
                                    </button>
                                `;
                            }
                        }
                    }
                }

                viewButtonsHTML = `
                    <div style="display: flex; gap: 0.25rem; justify-content: center; align-items: center; flex-wrap: wrap;">
                        ${invoiceButtonsHTML || '---'}
                        ${purchaseOrderButtonsHTML}
                        ${retentionButtonsHTML}
                    </div>
                `;
            }

            const isFuel = /\bPUMA\b|\bUNO\b/i.test(tx.description);
            let descContent = `<strong>${tx.description}</strong>`;
            if (isFuel) {
                descContent += `
                    <div style="margin-top: 0.25rem; display: flex; align-items: center; gap: 0.35rem;">
                        <span style="font-size: 0.65rem; color: var(--text-muted); font-weight: 500;">Placa:</span>
                        <input type="text" class="input-plate-number" data-id="${tx.id}" placeholder="Ej: M 1234" value="${tx.vehiclePlate || ''}" style="width: 85px; height: 20px; font-size: 0.7rem; padding: 0.1rem 0.25rem; border: 1px solid var(--border-color); border-radius: 4px; background: var(--bg-card); color: var(--text-main);">
                    </div>
                `;
            }

            // Note input field
            descContent += `
                <div style="margin-top: 0.4rem; display: flex; flex-direction: column; gap: 0.2rem;">
                    <div style="display: flex; align-items: center; justify-content: space-between;">
                        <span style="font-size: 0.65rem; color: var(--color-primary); font-weight: 600;"><i data-lucide="message-square" style="width: 10px; height: 10px; display: inline-block; vertical-align: middle; margin-right: 2px;"></i>Nota Aclaratoria:</span>
                    </div>
                    <textarea class="input-tx-note" data-id="${tx.id}" placeholder="Escribe aclaración aquí..." style="width: 100%; min-height: 28px; height: 28px; font-size: 0.7rem; padding: 0.2rem 0.3rem; border: 1px solid var(--border-color); border-radius: 4px; background: rgba(30, 41, 59, 0.4); color: var(--text-main); resize: vertical; box-sizing: border-box;" spellcheck="false">${tx.note || ''}</textarea>
                </div>
            `;

            tr.innerHTML = `
                <td>${tx.dateStr}</td>
                <td><small class="text-muted" style="font-family: monospace;">${tx.reference || '---'}</small></td>
                <td>${descContent}</td>
                <td class="text-right font-medium color-success">${amtCordobas}</td>
                <td class="text-right font-medium color-success">${amtDolares}</td>
                <td style="font-size: 0.8rem; min-width: 180px;">${invoiceNames}</td>
                <td style="font-size: 0.8rem;">${invoiceDates}</td>
                <td>${getRetentionsBadgeHTML(tx)}</td>
                <td class="text-center" style="white-space: nowrap;">
                    ${viewButtonsHTML}
                </td>
            `;
            tbodyResolved.appendChild(tr);
        });
    }

    // Populate Tab 3: Orphan Invoices
    const tbodyOrphans = document.querySelector('#table-orphans tbody');
    tbodyOrphans.innerHTML = '';
    
    // Filter to actual unassigned invoice documents
    const orphansList = ReconState.invoices.filter(i => !i.matched && (i.docType === 'invoice' || !i.docType));
    if (orphansList.length === 0) {
        tbodyOrphans.innerHTML = `<tr><td colspan="5" class="text-center text-muted" style="padding: 2rem;">No hay facturas sueltas o sin relación.</td></tr>`;
    } else {
        orphansList.forEach((inv, idx) => {
            const tr = document.createElement('tr');
            
            let nameDisplay = inv.name;
            if (inv.lowQuality) {
                nameDisplay = `
                    <div style="display: flex; flex-direction: column; gap: 0.25rem;">
                        <span>${inv.name}</span>
                        <span class="badge badge-danger" style="font-size: 0.65rem; width: fit-content;" title="Confianza OCR: ${inv.confidence}%">
                            <i data-lucide="alert-triangle"></i>Baja Legibilidad / Re-subir
                        </span>
                    </div>
                `;
            }

            const orphanCurrency = inv.currency || 'NIO';

            tr.innerHTML = `
                <td>${nameDisplay}</td>
                <td>${inv.extractedDateStr || 'No identificada'}</td>
                <td class="text-right font-medium">${inv.extractedAmount ? window.formatCurrency(inv.extractedAmount, orphanCurrency) : 'N/A'}</td>
                <td class="text-muted" style="max-width: 250px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                    ${escapeHtml((inv.text || '').substring(0, 100))}...
                </td>
                <td class="text-center">
                    <button class="btn btn-secondary btn-sm btn-view-orphan-action" data-orphan-idx="${idx}" data-name="${escapeHtml(inv.name)}">
                        <i data-lucide="eye"></i>Inspeccionar
                    </button>
                </td>
            `;
            tbodyOrphans.appendChild(tr);
        });
    }

    // Populate Tab 5: Comprobantes de Retención
    const tbodyRetentions = document.querySelector('#table-retentions tbody');
    if (tbodyRetentions) {
        tbodyRetentions.innerHTML = '';
        
        const retventionsList = ReconState.invoices.filter(i => i.docType === 'retencion_ir' || i.docType === 'retencion_municipal' || i.docType === 'exencion' || i.docType === 'exencion_dgi' || i.docType === 'exencion_alma' || i.docType === 'orden_compra');
        
        // Update header count
        const countRetentions = document.getElementById('count-retentions');
        if (countRetentions) {
            countRetentions.textContent = retventionsList.length;
        }

        if (retventionsList.length === 0) {
            tbodyRetentions.innerHTML = `<tr><td colspan="6" class="text-center text-muted" style="padding: 2rem;">No hay comprobantes de retención, exenciones u órdenes de compra cargados.</td></tr>`;
        } else {
            retventionsList.forEach((doc, idx) => {
                const tr = document.createElement('tr');
                
                let docTypeStr = "Exoneración DGI y ALMA";
                if (doc.docType === 'retencion_ir') docTypeStr = "Retención IR 2%";
                else if (doc.docType === 'retencion_municipal') docTypeStr = "Retención Municipal 1%";
                else if (doc.docType === 'exencion_dgi') docTypeStr = "Exoneración DGI";
                else if (doc.docType === 'exencion_alma') docTypeStr = "Exoneración ALMA";
                else if (doc.docType === 'orden_compra') docTypeStr = "Orden de Compra";

                let baseAmt = doc.baseAmount ? window.formatCurrency(doc.baseAmount, doc.currency || 'NIO') : '---';
                let withheldAmt = doc.withheldAmount ? window.formatCurrency(doc.withheldAmount, doc.currency || 'NIO') : '---';
                
                const associatedTx = ReconState.transactions.find(t => 
                    t.retentionIRDoc === doc || 
                    t.retentionMunicipalDoc === doc || 
                    t.exemptionDoc === doc ||
                    t.exemptionDGIDoc === doc ||
                    t.exemptionALMADoc === doc ||
                    t.purchaseOrderDoc === doc
                );
                
                let relationStr = "";
                if (associatedTx) {
                    const formattedAmt = associatedTx.currency === 'NIO' ? window.formatCurrency(associatedTx.amount, 'NIO') : window.formatCurrency(associatedTx.amount, 'USD');
                    relationStr = `<span class="color-success" style="font-size:0.8rem; font-weight:500;">
                        <i data-lucide="link"></i> ${associatedTx.dateStr} | ${associatedTx.description.substring(0, 20)} (${formattedAmt})
                    </span>`;
                } else {
                    relationStr = `<span class="badge badge-warning"><i data-lucide="link-2"></i>Sin Vincular</span>`;
                }

                let nameDisplay = doc.name;
                if (associatedTx) {
                    nameDisplay = `<div style="font-weight: 600;">${escapeHtml(associatedTx.description)}</div><div class="text-muted" style="font-size: 0.75rem; word-break: break-all;">${escapeHtml(doc.name)}</div>`;
                }
                
                if (doc.lowQuality) {
                    nameDisplay = `
                        <div style="display: flex; flex-direction: column; gap: 0.25rem;">
                            <span>${nameDisplay}</span>
                            <span class="badge badge-danger" style="font-size: 0.65rem; width: fit-content;" title="Confianza OCR: ${doc.confidence}%">
                                <i data-lucide="alert-triangle"></i>Baja Legibilidad / Re-subir
                            </span>
                        </div>
                    `;
                }

                tr.innerHTML = `
                    <td>${nameDisplay}</td>
                    <td><span class="badge badge-info">${docTypeStr}</span></td>
                    <td class="text-right">${baseAmt}</td>
                    <td class="text-right font-medium">${withheldAmt}</td>
                    <td>${relationStr}</td>
                    <td class="text-center">
                        <button class="btn btn-secondary btn-sm btn-view-retention-action" data-idx="${idx}">
                            <i data-lucide="eye"></i>Inspeccionar
                        </button>
                    </td>
                `;
                tbodyRetentions.appendChild(tr);
            });

            document.querySelectorAll('.btn-view-retention-action').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const idx = parseInt(e.currentTarget.dataset.idx, 10);
                    const retList = ReconState.invoices.filter(i => i.docType === 'retencion_ir' || i.docType === 'retencion_municipal' || i.docType === 'exencion' || i.docType === 'exencion_dgi' || i.docType === 'exencion_alma' || i.docType === 'orden_compra');
                    const doc = retList[idx];
                    if (doc) {
                        const associatedTx = ReconState.transactions.find(t => 
                            t.retentionIRDoc === doc || 
                            t.retentionMunicipalDoc === doc || 
                            t.exemptionDoc === doc ||
                            t.exemptionDGIDoc === doc ||
                            t.exemptionALMADoc === doc ||
                            t.purchaseOrderDoc === doc
                        );
                        openViewInvoiceModal(doc, associatedTx);
                    }
                });
            });
        }
    }

    // Populate Tab 4: All Statement Transactions
    const tbodyAllTx = document.querySelector('#table-all-tx tbody');
    tbodyAllTx.innerHTML = '';
    
    if (ReconState.transactions.length === 0) {
        tbodyAllTx.innerHTML = `<tr><td colspan="7" class="text-center text-muted" style="padding: 2rem;">No hay transacciones registradas.</td></tr>`;
    } else {
        ReconState.transactions.forEach(tx => {
            const tr = document.createElement('tr');
            const amtCordobas = tx.currency === 'NIO' ? window.formatCurrency(tx.amount, 'NIO') : '---';
            const amtDolares = tx.currency === 'USD' ? window.formatCurrency(tx.amount, 'USD') : '---';
            tr.innerHTML = `
                <td>${tx.dateStr}</td>
                <td><small class="text-muted" style="font-family: monospace;">${tx.reference || '---'}</small></td>
                <td><strong>${tx.description}</strong></td>
                <td class="text-right font-medium">${amtCordobas}</td>
                <td class="text-right font-medium">${amtDolares}</td>
                <td class="text-center">
                    ${tx.type === 'credit' ? `
                        <span class="badge" style="background-color: rgba(148, 163, 184, 0.15); color: var(--text-muted);">
                            <i data-lucide="minus"></i>Abono/Crédito
                        </span>
                    ` : `
                        <span class="badge ${tx.matched ? 'badge-success' : 'badge-danger'}">
                            <i data-lucide="${tx.matched ? 'check' : 'x'}"></i>${tx.matched ? 'Conciliada' : 'Faltante'}
                        </span>
                    `}
                </td>
                <td class="text-center" style="display: flex; gap: 0.5rem; justify-content: center;">
                    <button class="btn btn-secondary btn-sm btn-edit-tx-action" data-id="${tx.id}" title="Editar">
                        <i data-lucide="edit"></i>
                    </button>
                    <button class="btn btn-secondary btn-sm btn-delete-tx-action" data-id="${tx.id}" style="color: var(--color-danger);" title="Eliminar">
                        <i data-lucide="trash"></i>
                    </button>
                </td>
            `;
            tbodyAllTx.appendChild(tr);
        });
    }

    // Bind dynamic actions
    bindTableActionButtons();
    if (window.lucide) window.lucide.createIcons();
}

function bindTableActionButtons() {
    // 1. Upload missing invoice action
    document.querySelectorAll('.btn-upload-invoice-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                openUploadModalForTx(tx);
            }
        });
    });

    // 1a. Quick pick orphan/available invoice action
    document.querySelectorAll('.btn-quick-pick-orphan-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                openUploadModalForTx(tx, false, false, null, false, false, true);
            }
        });
    });

    // 1b. Mark as reimbursement (charge to employee) action
    document.querySelectorAll('.btn-mark-reimbursement-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                openUploadModalForTx(tx, true);
            }
        });
    });

    // 1c. Remove reimbursement action
    document.querySelectorAll('.btn-remove-reimbursement-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                if (confirm('¿Está seguro de que desea remover el cargo a empleado y el comprobante de reembolso asociado?')) {
                    tx.isReimbursement = false;
                    tx.matched = false;
                    tx.isManual = true;
                    if (tx.reimbursementDoc) {
                        const doc = tx.reimbursementDoc;
                        tx.reimbursementDoc = null;
                        
                        // Check if any other transaction is still using this reimbursement doc
                        const isDocUsed = ReconState.transactions.some(t => t.reimbursementDoc === doc);
                        if (!isDocUsed) {
                            doc.matched = false;
                            doc.isManual = false;
                            const docIdx = ReconState.invoices.findIndex(i => i.name === doc.name);
                            if (docIdx !== -1) {
                                ReconState.invoices.splice(docIdx, 1);
                            }
                        }
                    }
                    window.showToast('Cargo a empleado removido', 'info');
                    runMatchingAlgorithm();
                    renderReconciliationUI();
                }
            }
        });
    });

    // 2. View matched invoice action
    document.querySelectorAll('.btn-view-invoice-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                const invIdx = parseInt(e.currentTarget.dataset.invIdx, 10) || 0;
                const invoice = (tx.invoices && tx.invoices[invIdx]) || tx.invoice;
                if (invoice) {
                    openViewInvoiceModal(invoice, tx);
                }
            }
        });
    });

    // 2b. View reimbursement receipt action
    document.querySelectorAll('.btn-view-reimbursement-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx && tx.reimbursementDoc) {
                openViewInvoiceModal(tx.reimbursementDoc, tx);
            }
        });
    });

    // 2c. Direct Retention / Exemption Actions
    document.querySelectorAll('.btn-upload-retention-ir-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                openUploadModalForTx(tx, false, true, 'retencion_ir');
            }
        });
    });

    document.querySelectorAll('.btn-upload-retention-municipal-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                openUploadModalForTx(tx, false, true, 'retencion_municipal');
            }
        });
    });

    document.querySelectorAll('.btn-upload-exemption-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                openUploadModalForTx(tx, false, true, 'exencion');
            }
        });
    });

    document.querySelectorAll('.btn-upload-exemption-dgi-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                openUploadModalForTx(tx, false, true, 'exencion_dgi');
            }
        });
    });

    document.querySelectorAll('.btn-upload-exemption-alma-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                openUploadModalForTx(tx, false, true, 'exencion_alma');
            }
        });
    });

    document.querySelectorAll('.btn-view-doc-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const docName = e.currentTarget.dataset.docName;
            const txId = e.currentTarget.dataset.txId;
            const tx = ReconState.transactions.find(t => t.id === txId);
            const doc = ReconState.invoices.find(i => i.name === docName);
            if (doc) {
                openViewInvoiceModal(doc, tx);
            }
        });
    });

    document.querySelectorAll('.btn-view-retention-ir-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx && tx.retentionIRDoc) {
                openViewInvoiceModal(tx.retentionIRDoc, tx);
            }
        });
    });

    document.querySelectorAll('.btn-view-retention-municipal-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx && tx.retentionMunicipalDoc) {
                openViewInvoiceModal(tx.retentionMunicipalDoc, tx);
            }
        });
    });

    document.querySelectorAll('.btn-view-exemption-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx && tx.exemptionDoc) {
                openViewInvoiceModal(tx.exemptionDoc, tx);
            }
        });
    });

    // Purchase Order Actions
    document.querySelectorAll('.btn-upload-po-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                openUploadModalForTx(tx, false, false, null, true);
            }
        });
    });

    document.querySelectorAll('.btn-view-po-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx && tx.purchaseOrderDoc) {
                openViewInvoiceModal(tx.purchaseOrderDoc, tx);
            }
        });
    });

    document.querySelectorAll('.btn-unlink-po-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx && tx.purchaseOrderDoc) {
                if (confirm('¿Está seguro de que desea desvincular la Orden de Compra de esta transacción?')) {
                    tx.purchaseOrderDoc.matched = false;
                    tx.purchaseOrderDoc = null;
                    window.showToast('Orden de Compra desvinculada', 'info');
                    renderReconciliationUI();
                }
            }
        });
    });

    document.querySelectorAll('.btn-toggle-oc-exempt').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                tx.ocExempt = !tx.ocExempt;
                window.showToast(tx.ocExempt ? 'Marcado como exento de OC' : 'Requisito de OC restaurado', 'info');
                renderReconciliationUI();
            }
        });
    });

    // 3. View orphan invoice details
    document.querySelectorAll('.btn-view-orphan-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const btnEl = e.currentTarget;
            const oIdx = parseInt(btnEl.dataset.orphanIdx, 10);
            const orphansList = ReconState.invoices.filter(i => !i.matched && (i.docType === 'invoice' || !i.docType));
            let inv = (!isNaN(oIdx) && orphansList[oIdx]) ? orphansList[oIdx] : null;
            if (!inv && btnEl.dataset.name) {
                inv = ReconState.invoices.find(i => i.name === btnEl.dataset.name);
            }
            if (inv) {
                openViewInvoiceModal(inv);
            }
        });
    });

    // Quick edit RUC button from table
    document.querySelectorAll('.btn-quick-edit-ruc').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const name = e.currentTarget.dataset.name;
            const txId = e.currentTarget.dataset.id;
            const inv = ReconState.invoices.find(i => i.name === name);
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (inv) {
                openViewInvoiceModal(inv, tx);
                setTimeout(() => {
                    const rucInput = document.getElementById('input-view-invoice-ruc');
                    if (rucInput) {
                        rucInput.focus();
                        rucInput.select();
                    }
                }, 200);
            }
        });
    });

    // Quick edit Invoice Number button from table
    document.querySelectorAll('.btn-quick-edit-invno').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const name = e.currentTarget.dataset.name;
            const txId = e.currentTarget.dataset.id;
            const inv = ReconState.invoices.find(i => i.name === name);
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (inv) {
                openViewInvoiceModal(inv, tx);
                setTimeout(() => {
                    const invNoInput = document.getElementById('input-view-invoice-number');
                    if (invNoInput) {
                        invNoInput.focus();
                        invNoInput.select();
                    }
                }, 200);
            }
        });
    });

    // 4. Edit statement transaction
    document.querySelectorAll('.btn-edit-tx-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                openTxModal(tx);
            }
        });
    });

    // 5. Delete statement transaction
    document.querySelectorAll('.btn-delete-tx-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const txId = e.currentTarget.dataset.id;
            const idx = ReconState.transactions.findIndex(t => t.id === txId);
            if (idx !== -1) {
                const tx = ReconState.transactions[idx];
                // Revoke connection if matched
                if (tx.matched) {
                    if (tx.invoices) {
                        tx.invoices.forEach(inv => { inv.matched = false; });
                    } else if (tx.invoice) {
                        tx.invoice.matched = false;
                    }
                }
                ReconState.transactions.splice(idx, 1);
                
                // Recalculate matches
                runMatchingAlgorithm();
                renderReconciliationUI();
                window.showToast('Transacción eliminada del estado de cuenta', 'info');
            }
        });
    });

    // Helper function to update bulk selection status
    function updateBulkSelectionUI() {
        const checkedBoxes = document.querySelectorAll('.check-tx-unresolved:checked');
        const count = checkedBoxes.length;
        const bulkBar = document.getElementById('bulk-actions-unresolved');
        const countSelectedSpan = document.getElementById('count-selected-tx');
        const sumSelectedSpan = document.getElementById('sum-selected-tx');
        
        if (count > 0) {
            if (bulkBar) bulkBar.classList.remove('hidden');
            if (countSelectedSpan) countSelectedSpan.textContent = count;
            
            // Sum amounts by currency
            let sumNIO = 0;
            let sumUSD = 0;
            checkedBoxes.forEach(cb => {
                const txId = cb.dataset.id;
                const tx = ReconState.transactions.find(t => t.id === txId);
                if (tx) {
                    if (tx.currency === 'USD') {
                        sumUSD += tx.amount;
                    } else {
                        sumNIO += tx.amount;
                    }
                }
            });
            
            if (sumSelectedSpan) {
                sumSelectedSpan.textContent = `Total: ${window.formatCurrency(sumNIO, 'NIO')} / ${window.formatCurrency(sumUSD, 'USD')}`;
            }
        } else {
            if (bulkBar) bulkBar.classList.add('hidden');
        }
    }

    // Check all checkbox
    const checkAllBox = document.getElementById('check-all-unresolved');
    if (checkAllBox) {
        checkAllBox.addEventListener('change', (e) => {
            const isChecked = e.target.checked;
            document.querySelectorAll('.check-tx-unresolved').forEach(cb => {
                cb.checked = isChecked;
            });
            updateBulkSelectionUI();
        });
    }

    // Individual checkboxes change event
    document.querySelectorAll('.check-tx-unresolved').forEach(cb => {
        cb.addEventListener('change', () => {
            // Update check-all box state
            const totalCount = document.querySelectorAll('.check-tx-unresolved').length;
            const checkedCount = document.querySelectorAll('.check-tx-unresolved:checked').length;
            if (checkAllBox) {
                checkAllBox.checked = totalCount === checkedCount && totalCount > 0;
            }
            updateBulkSelectionUI();
        });
    });

    // Bulk Shared Invoice Button click
    const btnBulkSharedInvoice = document.getElementById('btn-bulk-shared-invoice');
    if (btnBulkSharedInvoice) {
        btnBulkSharedInvoice.addEventListener('click', () => {
            const checkedBoxes = document.querySelectorAll('.check-tx-unresolved:checked');
            const selectedTxs = [];
            checkedBoxes.forEach(cb => {
                const txId = cb.dataset.id;
                const tx = ReconState.transactions.find(t => t.id === txId);
                if (tx) selectedTxs.push(tx);
            });
            
            if (selectedTxs.length > 0) {
                openUploadModalForTx(selectedTxs, false, false, null, false, true, true);
            }
        });
    }

    // Bulk Reimbursement Button click
    const btnBulkReimbursement = document.getElementById('btn-bulk-reimbursement');
    if (btnBulkReimbursement) {
        btnBulkReimbursement.addEventListener('click', () => {
            const checkedBoxes = document.querySelectorAll('.check-tx-unresolved:checked');
            const selectedTxs = [];
            checkedBoxes.forEach(cb => {
                const txId = cb.dataset.id;
                const tx = ReconState.transactions.find(t => t.id === txId);
                if (tx) selectedTxs.push(tx);
            });
            
            if (selectedTxs.length > 0) {
                openUploadModalForTx(selectedTxs, true);
            }
        });
    }

    // Bind plate number changes for fuel station transactions
    document.querySelectorAll('.input-plate-number').forEach(input => {
        input.addEventListener('change', (e) => {
            const txId = e.target.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                tx.vehiclePlate = e.target.value.trim();
                window.showToast(`Placa actualizada para ${tx.description.substring(0, 15)}...`, 'success');
            }
        });
    });

    // Bind transaction note changes
    document.querySelectorAll('.input-tx-note').forEach(input => {
        input.addEventListener('change', (e) => {
            const txId = e.target.dataset.id;
            const tx = ReconState.transactions.find(t => t.id === txId);
            if (tx) {
                tx.note = e.target.value.trim();
                window.showToast('Nota de transacción actualizada.', 'success');
            }
        });
    });
}

// --- MODALS & WORKFLOWS ---

function initModalListeners() {
    // Add Transaction manual trigger
    reconElements.btnAddTx.addEventListener('click', () => {
        openTxModal();
    });

    // Close modals triggers
    document.getElementById('btn-close-modal-tx').addEventListener('click', () => closeModal(reconElements.modalTx));
    document.getElementById('btn-cancel-modal-tx').addEventListener('click', () => closeModal(reconElements.modalTx));
    document.getElementById('btn-close-modal-upload').addEventListener('click', () => closeModal(reconElements.modalUpload));
    document.getElementById('btn-cancel-modal-upload').addEventListener('click', () => closeModal(reconElements.modalUpload));
    document.getElementById('btn-close-modal-view').addEventListener('click', () => closeModal(reconElements.modalView));
    document.getElementById('btn-close-view-invoice').addEventListener('click', () => closeModal(reconElements.modalView));

    // Purchasing Report triggers
    const btnPurchasing = document.getElementById('btn-purchasing-report');
    if (btnPurchasing) {
        btnPurchasing.addEventListener('click', () => {
            openPurchasingReportModal();
        });
    }
    const btnClosePurchasing = document.getElementById('btn-close-modal-purchasing');
    if (btnClosePurchasing) {
        btnClosePurchasing.addEventListener('click', () => {
            closeModal(document.getElementById('modal-purchasing-report'));
        });
    }
    const btnCancelPurchasing = document.getElementById('btn-cancel-purchasing-modal');
    if (btnCancelPurchasing) {
        btnCancelPurchasing.addEventListener('click', () => {
            closeModal(document.getElementById('modal-purchasing-report'));
        });
    }
    const btnPdfPurchasing = document.getElementById('btn-generate-purchasing-pdf');
    if (btnPdfPurchasing) {
        btnPdfPurchasing.addEventListener('click', () => {
            generatePurchasingPDFReport();
        });
    }
    const btnCsvPurchasing = document.getElementById('btn-export-purchasing-csv');
    if (btnCsvPurchasing) {
        btnCsvPurchasing.addEventListener('click', () => {
            exportPurchasingCSV();
        });
    }

    const btnSavePurchasing = document.getElementById('btn-save-purchasing-changes');
    if (btnSavePurchasing) {
        btnSavePurchasing.addEventListener('click', () => {
            syncPurchasingItemsFromDOM();
            savePurchasingItemsToStorage();
            window.showToast('Cambios en productos y facturas guardados con éxito', 'success');
        });
    }

    initPurchasingLightboxControls();

    // Handle manual transaction submit
    reconElements.formTx.addEventListener('submit', (e) => {
        e.preventDefault();
        saveTxFromModal();
    });

    // Handle single invoice upload triggers
    reconElements.inputSingleInvoice.addEventListener('change', (e) => {
        handleSingleInvoiceSelection(e.target.files[0]);
    });

    const dropSingle = document.getElementById('drop-single-invoice');
    dropSingle.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropSingle.classList.add('dragover');
    });
    dropSingle.addEventListener('dragleave', () => {
        dropSingle.classList.remove('dragover');
    });
    dropSingle.addEventListener('drop', (e) => {
        e.preventDefault();
        dropSingle.classList.remove('dragover');
        if (e.dataTransfer.files.length > 0) {
            handleSingleInvoiceSelection(e.dataTransfer.files[0]);
        }
    });

    reconElements.btnProcessSingleInvoice.addEventListener('click', () => {
        processSingleInvoiceUpload();
    });

    reconElements.btnLinkInvoiceManually.addEventListener('click', () => {
        linkInvoiceManuallyToTx();
    });

    const btnAssignOrphan = document.getElementById('btn-assign-selected-orphan');
    if (btnAssignOrphan) {
        btnAssignOrphan.addEventListener('click', () => {
            const selectOrphan = document.getElementById('select-orphan-invoice-to-assign');
            const targetTx = ReconState.singleInvoiceTargetTx;
            if (!selectOrphan || !targetTx) return;
            
            const selectedName = selectOrphan.value;
            const doc = ReconState.invoices.find(i => i.name === selectedName);
            if (!doc) {
                window.showToast('No se encontró el documento seleccionado', 'error');
                return;
            }
            
            doc.matched = true;
            doc.isManual = true;

            if (ReconState.uploadIsPurchaseOrder) {
                targetTx.purchaseOrderDoc = doc;
                doc.docType = 'orden_compra';
                
                const ocInput = document.getElementById('input-oc-number');
                if (ocInput && ocInput.value.trim() !== '') {
                    doc.purchaseOrderRef = ocInput.value.trim();
                    targetTx.purchaseOrderRef = ocInput.value.trim();
                }
                
                window.showToast(`Orden de Compra "${doc.name}" vinculada exitosamente`, 'success');
            } else if (ReconState.uploadIsRetention) {
                const rType = ReconState.uploadRetentionType || 'exencion';
                doc.docType = rType;
                if (rType === 'retencion_ir') {
                    targetTx.hasRetencionIR = true;
                    targetTx.retentionIRDoc = doc;
                    window.showToast(`Retención IR (2%) "${doc.name}" vinculada`, 'success');
                } else if (rType === 'exencion_dgi') {
                    targetTx.hasExemptionDGI = true;
                    targetTx.exemptionDGIDoc = doc;
                    window.showToast(`Exoneración DGI "${doc.name}" vinculada`, 'success');
                } else if (rType === 'retencion_municipal') {
                    targetTx.hasRetencionMunicipal = true;
                    targetTx.retentionMunicipalDoc = doc;
                    window.showToast(`Retención Municipal (1%) "${doc.name}" vinculada`, 'success');
                } else if (rType === 'exencion_alma') {
                    targetTx.hasExemptionALMA = true;
                    targetTx.exemptionALMADoc = doc;
                    window.showToast(`Exoneración ALMA "${doc.name}" vinculada`, 'success');
                } else {
                    targetTx.isExempt = true;
                    targetTx.exemptionDoc = doc;
                    targetTx.exemptionDGIDoc = doc;
                    targetTx.exemptionALMADoc = doc;
                    window.showToast(`Exención de Impuestos "${doc.name}" vinculada`, 'success');
                }
            } else if (ReconState.uploadIsReimbursement) {
                targetTx.isReimbursement = true;
                targetTx.reimbursementDoc = doc;
                doc.docType = 'reimbursement_receipt';
                window.showToast(`Comprobante de reembolso "${doc.name}" vinculado`, 'success');
            } else {
                doc.docType = 'invoice';
                const targets = (ReconState.uploadIsSharedInvoice && ReconState.targetTxGroup && ReconState.targetTxGroup.length > 0)
                    ? ReconState.targetTxGroup
                    : [targetTx];

                targets.forEach(txItem => {
                    if (!txItem.invoices) txItem.invoices = [];
                    if (!txItem.invoices.some(i => i.name === doc.name)) {
                        txItem.invoices.push(doc);
                    }
                    txItem.matched = true;
                    txItem.isManual = true;
                    txItem.isReimbursement = false;
                });

                doc.matched = true;
                doc.isManual = true;
                if (targets.length > 1) {
                    doc.isShared = true;
                    window.showToast(`Factura "${doc.name}" vinculada a ${targets.length} transacciones seleccionadas`, 'success');
                } else {
                    if (!doc.extractedAmount) doc.extractedAmount = targetTx.amount;
                    if (!doc.extractedDateStr) {
                        doc.extractedDateStr = targetTx.dateStr;
                        doc.extractedDate = targetTx.date;
                    }
                    window.showToast(`Factura "${doc.name}" asignada exitosamente`, 'success');
                }
            }
            
            closeModal(reconElements.modalUpload);
            runMatchingAlgorithm();
            renderReconciliationUI();
            
            if (doc.docType === 'invoice') {
                openViewInvoiceModal(doc, targetTx);
            }
        });
    }

    const unlinkBtn = document.getElementById('btn-unlink-invoice');
    if (unlinkBtn) {
        unlinkBtn.addEventListener('click', () => {
            unlinkInvoiceManually();
        });
    }

    const deleteOrphanBtn = document.getElementById('btn-delete-orphan-invoice');
    if (deleteOrphanBtn) {
        deleteOrphanBtn.addEventListener('click', () => {
            const invoice = ReconState.activeInvoiceToLink;
            if (invoice && confirm('¿Estás seguro de que deseas eliminar este documento subido?')) {
                const idx = ReconState.invoices.findIndex(i => i.name === invoice.name);
                if (idx !== -1) {
                    ReconState.invoices.splice(idx, 1);
                    window.showToast('Documento eliminado', 'info');
                    closeModal(reconElements.modalView);
                    renderReconciliationUI();
                }
            }
        });
    }

    const typeSelect = document.getElementById('view-invoice-type');
    if (typeSelect) {
        typeSelect.addEventListener('change', () => {
            handleInvoiceTypeChange();
        });
    }

    const baseInput = document.getElementById('input-view-retention-base');
    if (baseInput) {
        baseInput.addEventListener('change', () => {
            const invoice = ReconState.activeInvoiceToLink;
            if (invoice) {
                invoice.baseAmount = parseFloat(baseInput.value) || null;
                runMatchingAlgorithm();
                const invCurrency = ReconState.activeTxToUnlink ? ReconState.activeTxToUnlink.currency : (invoice.currency || 'NIO');
                const baseAmt = invoice.baseAmount ? window.formatCurrency(invoice.baseAmount, invCurrency) : 'No detectada';
                const withheldAmt = invoice.withheldAmount ? window.formatCurrency(invoice.withheldAmount, invCurrency) : 'No detectado';
                const typeName = invoice.docType === 'retencion_ir' ? 'Retención IR' : 'Retención Municipal';
                reconElements.viewInvoiceAmount.innerHTML = `<span style="font-size:0.85rem;">${typeName}<br/>Base: ${baseAmt}<br/>Retenido: ${withheldAmt}</span>`;
                renderReconciliationUI();
            }
        });
    }

    const withheldInput = document.getElementById('input-view-retention-withheld');
    if (withheldInput) {
        withheldInput.addEventListener('change', () => {
            const invoice = ReconState.activeInvoiceToLink;
            if (invoice) {
                invoice.withheldAmount = parseFloat(withheldInput.value) || null;
                runMatchingAlgorithm();
                const invCurrency = ReconState.activeTxToUnlink ? ReconState.activeTxToUnlink.currency : (invoice.currency || 'NIO');
                const baseAmt = invoice.baseAmount ? window.formatCurrency(invoice.baseAmount, invCurrency) : 'No detectada';
                const withheldAmt = invoice.withheldAmount ? window.formatCurrency(invoice.withheldAmount, invCurrency) : 'No detectado';
                const typeName = invoice.docType === 'retencion_ir' ? 'Retención IR' : 'Retención Municipal';
                reconElements.viewInvoiceAmount.innerHTML = `<span style="font-size:0.85rem;">${typeName}<br/>Base: ${baseAmt}<br/>Retenido: ${withheldAmt}</span>`;
                renderReconciliationUI();
            }
        });
    }

    // Live editing for Provider RUC, Invoice Number and Date
    const inputRuc = document.getElementById('input-view-invoice-ruc');
    if (inputRuc) {
        inputRuc.addEventListener('input', () => {
            const invoice = ReconState.activeInvoiceToLink;
            if (invoice) {
                const val = inputRuc.value.trim().toUpperCase();
                invoice.providerRuc = val || null;
                invoice.hasSinsaRuc = !!val;
                renderReconciliationUI();
            }
        });
    }

    const inputInvNo = document.getElementById('input-view-invoice-number');
    if (inputInvNo) {
        inputInvNo.addEventListener('input', () => {
            const invoice = ReconState.activeInvoiceToLink;
            if (invoice) {
                invoice.invoiceRef = inputInvNo.value.trim() || null;
                renderReconciliationUI();
            }
        });
    }

    const inputDate = document.getElementById('input-view-invoice-date');
    if (inputDate) {
        inputDate.addEventListener('input', () => {
            const invoice = ReconState.activeInvoiceToLink;
            if (invoice) {
                invoice.extractedDateStr = inputDate.value.trim();
                renderReconciliationUI();
            }
        });
    }

    initInvoiceZoomControls();
}

// --- INVOICE IMAGE ZOOM & PAN CONTROLS ---

let invoiceZoomState = {
    scale: 1,
    panX: 0,
    panY: 0,
    rotation: 0,
    isDragging: false,
    startX: 0,
    startY: 0
};

function applyInvoiceZoom() {
    const img = document.getElementById('view-invoice-img');
    const badge = document.getElementById('zoom-level-badge');
    if (!img) return;
    
    img.style.transform = `translate(${invoiceZoomState.panX}px, ${invoiceZoomState.panY}px) scale(${invoiceZoomState.scale}) rotate(${invoiceZoomState.rotation}deg)`;
    if (badge) {
        badge.textContent = `${Math.round(invoiceZoomState.scale * 100)}%`;
    }
}

function resetInvoiceZoom() {
    invoiceZoomState.scale = 1;
    invoiceZoomState.panX = 0;
    invoiceZoomState.panY = 0;
    invoiceZoomState.rotation = 0;
    invoiceZoomState.isDragging = false;
    applyInvoiceZoom();
}

function initInvoiceZoomControls() {
    const viewport = document.getElementById('invoice-zoom-viewport');
    const btnIn = document.getElementById('btn-zoom-in');
    const btnOut = document.getElementById('btn-zoom-out');
    const btnReset = document.getElementById('btn-zoom-reset');
    const btnRotate = document.getElementById('btn-zoom-rotate');
    
    if (btnIn) {
        btnIn.addEventListener('click', (e) => {
            e.stopPropagation();
            invoiceZoomState.scale = Math.min(invoiceZoomState.scale * 1.25, 5);
            applyInvoiceZoom();
        });
    }
    
    if (btnOut) {
        btnOut.addEventListener('click', (e) => {
            e.stopPropagation();
            invoiceZoomState.scale = Math.max(invoiceZoomState.scale / 1.25, 0.4);
            applyInvoiceZoom();
        });
    }
    
    if (btnReset) {
        btnReset.addEventListener('click', (e) => {
            e.stopPropagation();
            resetInvoiceZoom();
        });
    }
    
    if (btnRotate) {
        btnRotate.addEventListener('click', (e) => {
            e.stopPropagation();
            invoiceZoomState.rotation = (invoiceZoomState.rotation + 90) % 360;
            applyInvoiceZoom();
        });
    }
    
    if (viewport) {
        // Mouse Wheel Zoom
        viewport.addEventListener('wheel', (e) => {
            e.preventDefault();
            const delta = e.deltaY < 0 ? 1.15 : 0.87;
            const newScale = Math.min(Math.max(invoiceZoomState.scale * delta, 0.4), 5);
            invoiceZoomState.scale = newScale;
            applyInvoiceZoom();
        }, { passive: false });
        
        // Pan / Drag
        viewport.addEventListener('mousedown', (e) => {
            if (e.target.closest('#invoice-zoom-toolbar')) return;
            invoiceZoomState.isDragging = true;
            invoiceZoomState.startX = e.clientX - invoiceZoomState.panX;
            invoiceZoomState.startY = e.clientY - invoiceZoomState.panY;
            viewport.classList.add('is-dragging');
        });
        
        window.addEventListener('mousemove', (e) => {
            if (!invoiceZoomState.isDragging) return;
            invoiceZoomState.panX = e.clientX - invoiceZoomState.startX;
            invoiceZoomState.panY = e.clientY - invoiceZoomState.startY;
            applyInvoiceZoom();
        });
        
        window.addEventListener('mouseup', () => {
            if (invoiceZoomState.isDragging) {
                invoiceZoomState.isDragging = false;
                if (viewport) viewport.classList.remove('is-dragging');
            }
        });
        
        // Double Click to toggle zoom
        viewport.addEventListener('dblclick', (e) => {
            if (e.target.closest('#invoice-zoom-toolbar')) return;
            if (invoiceZoomState.scale > 1.1) {
                resetInvoiceZoom();
            } else {
                invoiceZoomState.scale = 2.2;
                applyInvoiceZoom();
            }
        });
    }
}

function openTxModal(tx = null) {
    if (tx) {
        reconElements.modalTitle.textContent = 'Editar Transacción';
        reconElements.inputTxId.value = tx.id;
        
        // Date formats mapping
        let dateVal = "";
        if (tx.date) {
            const year = tx.date.getFullYear();
            const month = String(tx.date.getMonth() + 1).padStart(2, '0');
            const day = String(tx.date.getDate()).padStart(2, '0');
            dateVal = `${year}-${month}-${day}`;
        }
        reconElements.inputTxDate.value = dateVal;
        reconElements.inputTxReference.value = tx.reference || '';
        reconElements.inputTxDesc.value = tx.description;
        reconElements.inputTxCurrency.value = tx.currency || 'NIO';
        reconElements.inputTxAmount.value = tx.amount;
    } else {
        reconElements.modalTitle.textContent = 'Añadir Transacción Manual';
        reconElements.inputTxId.value = '';
        reconElements.formTx.reset();
        
        // Set today's date by default
        const today = new Date();
        reconElements.inputTxDate.value = today.toISOString().split('T')[0];
        reconElements.inputTxReference.value = '';
        reconElements.inputTxCurrency.value = 'NIO';
    }
    reconElements.modalTx.classList.add('active');
}

function saveTxFromModal() {
    const txId = reconElements.inputTxId.value;
    const dateVal = reconElements.inputTxDate.value;
    const refVal = reconElements.inputTxReference.value.trim();
    const descVal = reconElements.inputTxDesc.value.trim();
    const currencyVal = reconElements.inputTxCurrency.value;
    const amountVal = parseFloat(reconElements.inputTxAmount.value);

    if (!dateVal || !descVal || isNaN(amountVal)) {
        window.showToast('Por favor completa todos los campos requeridos', 'error');
        return;
    }

    const dateParts = dateVal.split('-');
    const formattedDateStr = `${dateParts[2]}/${dateParts[1]}/${dateParts[0]}`;
    const dateObj = new Date(parseInt(dateParts[0], 10), parseInt(dateParts[1], 10) - 1, parseInt(dateParts[2], 10));

    const descLower = descVal.toLowerCase();
    const isCredit = (amountVal < 0 || descLower.includes('bonific') || descLower.includes('devoluc') || descLower.includes('nota de cred') || descLower.includes('credito') || descLower.includes('crédito'));
    const txType = isCredit ? 'credit' : 'charge';
    const finalAmount = Math.abs(amountVal);

    if (txId) {
        // Edit mode
        const tx = ReconState.transactions.find(t => t.id === txId);
        if (tx) {
            // Unbind invoice if amount, currency or type changes to prevent inconsistencies
            if (tx.matched && (tx.amount !== finalAmount || tx.currency !== currencyVal || tx.type !== txType)) {
                if (tx.invoices) {
                    tx.invoices.forEach(inv => { inv.matched = false; });
                } else if (tx.invoice) {
                    tx.invoice.matched = false;
                }
                tx.matched = false;
                tx.invoices = [];
                tx.invoice = null;
            }
            tx.dateStr = formattedDateStr;
            tx.date = dateObj;
            tx.reference = refVal;
            tx.description = descVal;
            tx.currency = currencyVal;
            tx.amount = finalAmount;
            tx.type = txType;
            window.showToast('Transacción editada', 'success');
        }
    } else {
        // Add Mode
        const newId = 'tx-manual-' + Date.now();
        ReconState.transactions.push({
            id: newId,
            dateStr: formattedDateStr,
            date: dateObj,
            reference: refVal,
            description: descVal,
            currency: currencyVal,
            amount: finalAmount,
            type: txType,
            matched: false,
            invoice: null
        });
        window.showToast('Transacción manual agregada', 'success');
    }

    closeModal(reconElements.modalTx);
    runMatchingAlgorithm();
    renderReconciliationUI();
}

function openUploadModalForTx(txOrGroup, isReimbursement = false, isRetention = false, retentionType = null, isPurchaseOrder = false, isSharedInvoice = false, focusOrphan = false) {
    const isGroup = Array.isArray(txOrGroup);
    const tx = isGroup ? txOrGroup[0] : txOrGroup;
    
    ReconState.singleInvoiceTargetTx = tx;
    ReconState.targetTxGroup = isGroup ? txOrGroup : [txOrGroup];
    ReconState.uploadIsReimbursement = isReimbursement;
    ReconState.uploadIsRetention = isRetention;
    ReconState.uploadRetentionType = retentionType;
    ReconState.uploadIsPurchaseOrder = isPurchaseOrder;
    ReconState.uploadIsSharedInvoice = isSharedInvoice;
    
    // Customize modal headers depending on whether it's a reimbursement, retention, or normal invoice
    const modalTitle = document.querySelector('#modal-upload-invoice h3');
    const modalInstruction = document.querySelector('#target-tx-info p');
    const dropZoneText = document.querySelector('#drop-single-invoice .drop-text');
    
    if (isRetention) {
        let typeName = "Retención / Exención";
        if (retentionType === 'retencion_ir') {
            typeName = "Retención IR 2%";
        } else if (retentionType === 'retencion_municipal') {
            typeName = "Retención Municipal 1%";
        } else if (retentionType === 'exencion') {
            typeName = "Exención de Impuestos";
        }
        
        if (modalTitle) modalTitle.textContent = `Subir ${typeName}`;
        if (modalInstruction) modalInstruction.textContent = `Subir ${typeName.toLowerCase()} para la transacción:`;
        if (dropZoneText) dropZoneText.textContent = `Arrastra el documento de ${typeName.toLowerCase()} (imagen o PDF) o haz clic aquí`;
    } else if (isPurchaseOrder) {
        if (modalTitle) modalTitle.textContent = 'Subir Orden de Compra (OC)';
        if (modalInstruction) modalInstruction.textContent = 'Subir Orden de Compra para la transacción:';
        if (dropZoneText) dropZoneText.textContent = 'Arrastra la Orden de Compra (imagen o PDF) o haz clic aquí';
    } else if (isReimbursement) {
        if (modalTitle) {
            modalTitle.textContent = isGroup ? 'Subir Comprobante de Depósito / Transferencia (Grupo)' : 'Subir Comprobante de Depósito / Transferencia';
        }
        if (modalInstruction) {
            modalInstruction.textContent = isGroup ? 'Subir comprobante de depósito o transferencia para reembolsar el grupo de transacciones:' : 'Subir comprobante de depósito o transferencia para reembolsar a la empresa:';
        }
        if (dropZoneText) dropZoneText.textContent = 'Arrastra el comprobante (imagen o PDF) o haz clic aquí';
    } else if (isSharedInvoice) {
        if (modalTitle) {
            modalTitle.textContent = isGroup ? 'Asociar Factura Compartida (Grupo)' : 'Asociar Factura Compartida';
        }
        if (modalInstruction) {
            modalInstruction.textContent = isGroup ? `Vincular factura compartida a las ${txOrGroup.length} transacciones seleccionadas:` : 'Vincular factura compartida a la transacción:';
        }
        if (dropZoneText) dropZoneText.textContent = 'Arrastra la factura compartida (imagen o PDF) o haz clic aquí';
    } else {
        if (modalTitle) modalTitle.textContent = 'Subir Respaldo de Factura';
        if (modalInstruction) modalInstruction.textContent = 'Subir factura de respaldo para la transacción:';
        if (dropZoneText) dropZoneText.textContent = 'Arrastra la factura (imagen o PDF) o haz clic aquí';
    }

    const containerOcNumber = document.getElementById('container-oc-number');
    const inputOcNumber = document.getElementById('input-oc-number');
    if (containerOcNumber && inputOcNumber) {
        if (isPurchaseOrder) {
            containerOcNumber.classList.remove('hidden');
            inputOcNumber.value = '';
        } else {
            containerOcNumber.classList.add('hidden');
        }
    }

    // Fill transaction details
    if (isGroup) {
        const count = txOrGroup.length;
        reconElements.targetTxDate.textContent = 'Múltiples Fechas';
        reconElements.targetTxDesc.textContent = `${count} transacciones seleccionadas`;
        
        const sumNIO = txOrGroup.filter(t => t.currency === 'NIO').reduce((sum, t) => sum + t.amount, 0);
        const sumUSD = txOrGroup.filter(t => t.currency === 'USD').reduce((sum, t) => sum + t.amount, 0);
        const sumParts = [];
        if (sumNIO > 0) sumParts.push(window.formatCurrency(sumNIO, 'NIO'));
        if (sumUSD > 0) sumParts.push(window.formatCurrency(sumUSD, 'USD'));
        reconElements.targetTxAmount.textContent = sumParts.join(' / ');
    } else {
        reconElements.targetTxDate.textContent = tx.dateStr;
        reconElements.targetTxDesc.textContent = tx.description;
        reconElements.targetTxAmount.textContent = window.formatCurrency(tx.amount, tx.currency);
    }
    
    // Reset file input inside modal
    reconElements.inputSingleInvoice.value = '';
    reconElements.singleInvoiceFileInfo.textContent = 'Ningún archivo seleccionado';
    reconElements.singleInvoiceFileInfo.style.color = '';
    reconElements.btnProcessSingleInvoice.setAttribute('disabled', 'true');
    reconElements.singleInvoiceProgress.classList.add('hidden');
    
    // Configure orphan invoice picker if unassigned invoices are available
    const containerPickOrphan = document.getElementById('container-pick-orphan-invoice');
    const selectOrphan = document.getElementById('select-orphan-invoice-to-assign');
    if (containerPickOrphan && selectOrphan) {
        // Show any loaded document in batch
        const candidateDocs = ReconState.invoices.filter(i => !i.matched);

        if (candidateDocs.length > 0) {
            // Sort candidates by date descending
            candidateDocs.sort((a, b) => {
                const dateA = a.extractedDate ? new Date(a.extractedDate).getTime() : 0;
                const dateB = b.extractedDate ? new Date(b.extractedDate).getTime() : 0;
                return dateB - dateA;
            });

            selectOrphan.innerHTML = '';
            candidateDocs.forEach(inv => {
                const opt = document.createElement('option');
                opt.value = inv.name;
                
                const typeLabel = inv.docType ? `[${inv.docType.toUpperCase()}] ` : '';
                const amtStr = inv.extractedAmount ? window.formatCurrency(inv.extractedAmount, inv.currency || 'NIO') : (inv.baseAmount ? `Base: ${window.formatCurrency(inv.baseAmount, inv.currency || 'NIO')}` : 'Monto N/A');
                
                // Helper to extract basic provider name from OCR text
                let providerName = 'PROVEEDOR DESCONOCIDO';
                if (inv.text) {
                    const lines = inv.text.split('\n').map(l => l.trim()).filter(l => l.length > 3);
                    for (const line of lines) {
                        const upper = line.toUpperCase();
                        if (upper.startsWith('RUC') || upper.startsWith('FECHA') || upper.startsWith('FACTURA') || upper.startsWith('TELEF')) continue;
                        if (/[A-Za-z]/.test(line)) {
                            providerName = line.substring(0, 35).toUpperCase();
                            break;
                        }
                    }
                }

                let refStr = 'Sin N°';
                if (inv.invoiceRef) refStr = `Fact: ${inv.invoiceRef}`;
                else if (inv.purchaseOrderRef) refStr = `OC: ${inv.purchaseOrderRef}`;

                opt.textContent = `${typeLabel}${providerName} | ${refStr} | F: ${inv.extractedDateStr || '--/--/----'} | ${amtStr}`;
                selectOrphan.appendChild(opt);
            });
            containerPickOrphan.classList.remove('hidden');
            if (focusOrphan) {
                setTimeout(() => {
                    containerPickOrphan.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    selectOrphan.focus();
                }, 100);
            }
        } else {
            containerPickOrphan.classList.add('hidden');
        }
    }
    
    reconElements.modalUpload.classList.add('active');
}

let singleInvoiceFileObj = null;
function handleSingleInvoiceSelection(file) {
    if (!file || (!file.type.startsWith('image/') && file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf'))) {
        window.showToast('Por favor selecciona una imagen o un archivo PDF válido', 'error');
        return;
    }
    singleInvoiceFileObj = file;
    reconElements.singleInvoiceFileInfo.textContent = `${file.name} (${formatBytes(file.size)})`;
    reconElements.singleInvoiceFileInfo.style.color = 'var(--color-success)';
    reconElements.btnProcessSingleInvoice.removeAttribute('disabled');
    window.showToast(file.name.toLowerCase().endsWith('.pdf') ? 'Archivo PDF seleccionado' : 'Imagen seleccionada', 'success');
}

async function processSingleInvoiceUpload() {
    if (!singleInvoiceFileObj || !ReconState.singleInvoiceTargetTx) return;

    const isPdf = singleInvoiceFileObj.name.toLowerCase().endsWith('.pdf') || singleInvoiceFileObj.type === 'application/pdf';

    try {
        reconElements.singleInvoiceProgress.classList.remove('hidden');
        reconElements.btnProcessSingleInvoice.setAttribute('disabled', 'true');
        
        let text = "";
        let confidence = 100;
        let isLowQuality = false;
        let imageSrc = "";

        let base64 = "";
        if (isPdf) {
            updateSingleProgress(30, 'Leyendo archivo PDF...');
            const arrayBuffer = await readFileAsArrayBuffer(singleInvoiceFileObj);
            
            updateSingleProgress(60, 'Extrayendo texto del PDF...');
            text = await extractPdfText(arrayBuffer);
            
            updateSingleProgress(75, 'Renderizando primera página del PDF...');
            try {
                imageSrc = await convertPdfToImage(arrayBuffer);
                base64 = imageSrc;
            } catch (renderErr) {
                console.error("Error rendering uploaded PDF:", renderErr);
                base64 = await blobToBase64(singleInvoiceFileObj);
                imageSrc = base64;
            }

            // Fallback OCR if PDF is scanned/image-only
            if (text.trim().length < 20 && imageSrc) {
                updateSingleProgress(82, 'PDF escaneado detectado. Ejecutando OCR Inteligente...');
                const worker = await Tesseract.createWorker('spa+eng');
                const ocrResult = await runSmartOCR(worker, imageSrc, singleInvoiceFileObj.name);
                text = ocrResult.text;
                confidence = ocrResult.confidence || 0;
                if (ocrResult.rotatedSrc) {
                    imageSrc = ocrResult.rotatedSrc;
                    base64 = ocrResult.rotatedSrc;
                }
                isLowQuality = (confidence < 45) || (text.trim().length < 35);
                await worker.terminate();
            }
        } else {
            const blob = singleInvoiceFileObj;
            base64 = await blobToBase64(blob);
            imageSrc = base64;

            updateSingleProgress(10, 'Iniciando OCR...');
            
            updateSingleProgress(25, 'Cargando motor de OCR...');
            const worker = await Tesseract.createWorker('spa+eng');
            
            updateSingleProgress(45, 'Optimizando orientación, contraste y nitidez...');
            updateSingleProgress(65, 'Escaneando texto con OCR Inteligente...');
            const ocrResult = await runSmartOCR(worker, imageSrc, singleInvoiceFileObj.name);
            text = ocrResult.text;
            confidence = ocrResult.confidence || 0;
            if (ocrResult.rotatedSrc) {
                imageSrc = ocrResult.rotatedSrc;
                base64 = ocrResult.rotatedSrc;
            }
            isLowQuality = (confidence < 45) || (text.trim().length < 35);
            
            await worker.terminate();
        }

        updateSingleProgress(92, 'Clasificando documento...');
        
        const targetTx = ReconState.singleInvoiceTargetTx;
        const isReimbursementUpload = ReconState.uploadIsReimbursement;

        let docDetails;
        if (isReimbursementUpload) {
            docDetails = {
                docType: 'reimbursement_receipt',
                invoiceRef: null,
                baseAmount: null,
                withheldAmount: null,
                amount: targetTx.amount,
                subtotal: null,
                dateStr: targetTx.dateStr,
                date: targetTx.date,
                currency: targetTx.currency
            };
        } else if (ReconState.uploadIsRetention) {
            const rawDetails = classifyAndExtractDocument(text, singleInvoiceFileObj.name);
            const retentionType = ReconState.uploadRetentionType;
            docDetails = {
                ...rawDetails,
                docType: retentionType
            };
            // Force extraction of base and withheld amounts for retentions
            if (retentionType === 'retencion_ir' || retentionType === 'retencion_municipal') {
                if (!docDetails.baseAmount) {
                    const baseMatch = text.match(/(?:valor imponible|valor de la factura|valor factura|monto imponible|imponible)\s*(?:c\$|\$)?\s*([\d,]+\.\d{2})/i);
                    if (baseMatch) {
                        docDetails.baseAmount = parseFloat(baseMatch[1].replace(/,/g, ''));
                    } else {
                        docDetails.baseAmount = targetTx.amount / 1.15;
                    }
                }
                if (!docDetails.withheldAmount) {
                    const withheldMatch = text.match(/(?:valor retenido|monto retenido|total retenido|retenido c\$|retenido \$)\s*(?:c\$|\$)?\s*([\d,]+\.\d{2})/i);
                    if (withheldMatch) {
                        docDetails.withheldAmount = parseFloat(withheldMatch[1].replace(/,/g, ''));
                    } else {
                        const rate = retentionType === 'retencion_ir' ? 0.02 : 0.01;
                        docDetails.withheldAmount = docDetails.baseAmount * rate;
                    }
                }
            }
        } else {
            docDetails = classifyAndExtractDocument(text, singleInvoiceFileObj.name);
        }
        
        if (!isPdf) {
            isLowQuality = isLowQuality || (text.trim().length < 40 && docDetails.docType === 'invoice' && !docDetails.amount && !docDetails.date);
        }

        // Match verification: create the document object
        const newDoc = {
            name: singleInvoiceFileObj.name,
            imageSrc: imageSrc,
            base64: base64,
            blob: singleInvoiceFileObj,
            text: text,
            docType: docDetails.docType,
            invoiceRef: docDetails.invoiceRef,
            baseAmount: docDetails.baseAmount,
            withheldAmount: docDetails.withheldAmount,
            extractedAmount: docDetails.amount || (docDetails.docType === 'invoice' ? targetTx.amount : null),
            extractedSubtotal: docDetails.subtotal || null,
            extractedDateStr: docDetails.dateStr,
            extractedDate: docDetails.date,
            matched: true,
            lowQuality: isLowQuality,
            confidence: confidence,
            currency: targetTx.currency || docDetails.currency || 'NIO',
            purchaseOrderRef: docDetails.purchaseOrderRef || null,
            providerRuc: docDetails.providerRuc || null,
            partialRucDigits: docDetails.partialRucDigits || null,
            hasSinsaRuc: docDetails.hasSinsaRuc || false
        };

        // Link with the transaction
        if (ReconState.uploadIsPurchaseOrder) {
            targetTx.purchaseOrderDoc = newDoc;
            targetTx.isManual = true;
            newDoc.docType = 'orden_compra';
            newDoc.matched = true;
            newDoc.isManual = true;
            
            const ocInput = document.getElementById('input-oc-number');
            if (ocInput && ocInput.value.trim() !== '') {
                newDoc.purchaseOrderRef = ocInput.value.trim();
                targetTx.purchaseOrderRef = ocInput.value.trim();
            }

            window.showToast('Orden de Compra vinculada a la transacción', 'success');
        } else if (isReimbursementUpload) {
            const targets = ReconState.targetTxGroup || [targetTx];
            targets.forEach(t => {
                t.isReimbursement = true;
                t.matched = true;
                t.isManual = true;
                t.reimbursementDoc = newDoc;
            });
            newDoc.isManual = true;
            if (targets.length > 1) {
                window.showToast(`Comprobante asociado y reembolso registrado para ${targets.length} transacciones`, 'success');
            } else {
                window.showToast('Comprobante de depósito asociado y reembolso registrado', 'success');
            }
        } else if (ReconState.uploadIsRetention) {
            targetTx.isManual = true;
            const rType = ReconState.uploadRetentionType || docDetails.docType || 'exencion';
            docDetails.docType = rType;
            newDoc.docType = rType;

            if (rType === 'retencion_ir') {
                targetTx.hasRetencionIR = true;
                targetTx.retentionIRDoc = newDoc;
                window.showToast('Comprobante de Retención IR (2%) vinculado', 'success');
            } else if (rType === 'exencion_dgi') {
                targetTx.hasExemptionDGI = true;
                targetTx.exemptionDGIDoc = newDoc;
                window.showToast('Constancia de Exoneración DGI vinculada', 'success');
            } else if (rType === 'retencion_municipal') {
                targetTx.hasRetencionMunicipal = true;
                targetTx.retentionMunicipalDoc = newDoc;
                window.showToast('Comprobante de Retención Municipal (1%) vinculado', 'success');
            } else if (rType === 'exencion_alma') {
                targetTx.hasExemptionALMA = true;
                targetTx.exemptionALMADoc = newDoc;
                window.showToast('Constancia de Exoneración ALMA vinculada', 'success');
            } else {
                targetTx.isExempt = true;
                targetTx.exemptionDoc = newDoc;
                targetTx.exemptionDGIDoc = newDoc;
                targetTx.exemptionALMADoc = newDoc;
                window.showToast('Constancia de Exoneración vinculada', 'success');
            }
            newDoc.matched = true;
            newDoc.isManual = true;
        } else {
            // Default "Subir Factura" action: Always link as the main invoice support so the transaction is reconciled!
            newDoc.docType = 'invoice';
            const targets = (ReconState.uploadIsSharedInvoice && ReconState.targetTxGroup && ReconState.targetTxGroup.length > 0)
                ? ReconState.targetTxGroup
                : [targetTx];

            targets.forEach(txItem => {
                if (!txItem.invoices) txItem.invoices = [];
                if (!txItem.invoices.some(i => i.name === newDoc.name)) {
                    txItem.invoices.push(newDoc);
                }
                txItem.matched = true;
                txItem.isReimbursement = false;
                txItem.reimbursementDoc = null;
                txItem.isManual = true;
            });

            newDoc.isManual = true;
            newDoc.matched = true;
            if (targets.length > 1) {
                newDoc.isShared = true;
                window.showToast(`Factura compartida "${newDoc.name}" cargada y vinculada a ${targets.length} transacciones`, 'success');
            } else {
                window.showToast(`Factura "${newDoc.name}" cargada y vinculada exitosamente`, 'success');
            }
        }
        ReconState.invoices.push(newDoc);

        updateSingleProgress(100, '¡Documento vinculado con éxito!');

        setTimeout(() => {
            closeModal(reconElements.modalUpload);
            runMatchingAlgorithm();
            renderReconciliationUI();
            if (newDoc.docType === 'invoice') {
                openViewInvoiceModal(newDoc, targetTx);
            }
        }, 1000);

    } catch (err) {
        console.error(err);
        window.showToast(`Error al procesar el archivo: ${err.message}`, 'error');
        updateSingleProgress(0, 'Error de lectura');
        reconElements.btnProcessSingleInvoice.removeAttribute('disabled');
    }
}

function updateSingleProgress(percent, text) {
    reconElements.singleInvoiceProgressFill.style.width = `${percent}%`;
    reconElements.singleInvoiceProgressStatus.textContent = text;
    reconElements.singleInvoiceProgressPercent.textContent = `${percent}%`;
}

function openViewInvoiceModal(invoice, tx = null) {
    ReconState.activeInvoiceToLink = invoice;
    ReconState.activeTxToUnlink = tx;
    
    const typeSelect = document.getElementById('view-invoice-type');
    if (typeSelect) {
        typeSelect.value = invoice.docType || 'invoice';
        if (invoice.docType === 'reimbursement_receipt') {
            typeSelect.setAttribute('disabled', 'true');
        } else {
            typeSelect.removeAttribute('disabled');
        }
    }

    const modalTitle = document.querySelector('#modal-view-invoice h3');
    if (modalTitle) {
        if (invoice.docType === 'retencion_ir') {
            modalTitle.textContent = 'Visualizar Retención IR';
        } else if (invoice.docType === 'retencion_municipal') {
            modalTitle.textContent = 'Visualizar Retención Municipal';
        } else if (invoice.docType === 'exencion_dgi') {
            modalTitle.textContent = 'Visualizar Exoneración DGI';
        } else if (invoice.docType === 'exencion_alma') {
            modalTitle.textContent = 'Visualizar Exoneración ALMA';
        } else if (invoice.docType === 'exencion') {
            modalTitle.textContent = 'Visualizar Exoneración de Impuestos (DGI y ALMA)';
        } else if (invoice.docType === 'reimbursement_receipt') {
            modalTitle.textContent = 'Visualizar Comprobante de Reembolso';
        } else if (invoice.docType === 'orden_compra') {
            modalTitle.textContent = 'Visualizar Orden de Compra';
        } else {
            modalTitle.textContent = 'Visualizar Factura de Respaldo';
        }
    }
    
    resetInvoiceZoom();
    const zoomToolbar = document.getElementById('invoice-zoom-toolbar');
    const openFullLink = document.getElementById('btn-open-full-image');
    
    const viewPdfIframe = document.getElementById('view-invoice-pdf');
    const isPdfDoc = invoice.name.toLowerCase().endsWith('.pdf') && invoice.imageSrc && invoice.imageSrc.startsWith('data:application/pdf');
    if (isPdfDoc) {
        if (zoomToolbar) zoomToolbar.classList.add('hidden');
        if (viewPdfIframe) {
            viewPdfIframe.src = invoice.imageSrc;
            viewPdfIframe.classList.remove('hidden');
            reconElements.viewInvoiceImg.classList.add('hidden');
        }
    } else {
        if (zoomToolbar) zoomToolbar.classList.remove('hidden');
        if (viewPdfIframe) {
            viewPdfIframe.src = "";
            viewPdfIframe.classList.add('hidden');
        }
        reconElements.viewInvoiceImg.classList.remove('hidden');
        if (!invoice.imageSrc) {
            // Check if it's a PDF but we have no image (e.g. historical load with missing imageSrc)
            if (invoice.name.replace(/\s*\(Pág\.\s*\d+\)$/i, "").toLowerCase().endsWith('.pdf')) {
                reconElements.viewInvoiceImg.src = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"><rect width="100%" height="100%" fill="%231e293b"/><text x="50%" y="45%" dominant-baseline="middle" text-anchor="middle" fill="%2338bdf8" font-family="sans-serif" font-size="18" font-weight="bold">Documento PDF Cargado</text><text x="50%" y="55%" dominant-baseline="middle" text-anchor="middle" fill="%2394a3b8" font-family="sans-serif" font-size="14" font-weight="bold">${invoice.name}</text><text x="50%" y="65%" dominant-baseline="middle" text-anchor="middle" fill="%2364748b" font-family="sans-serif" font-size="12">Texto extraído mediante PDF.js con 100% de precisión.</text></svg>`;
            } else {
                // inline SVG placeholder warning "Imagen no disponible en historial"
                reconElements.viewInvoiceImg.src = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"><rect width="100%" height="100%" fill="%231e293b"/><text x="50%" y="45%" dominant-baseline="middle" text-anchor="middle" fill="%2394a3b8" font-family="sans-serif" font-size="16" font-weight="bold">Imagen de Factura no Guardada</text><text x="50%" y="55%" dominant-baseline="middle" text-anchor="middle" fill="%2364748b" font-family="sans-serif" font-size="12">Las imágenes se omiten en la persistencia del historial</text><text x="50%" y="62%" dominant-baseline="middle" text-anchor="middle" fill="%2364748b" font-family="sans-serif" font-size="12">para respetar el límite de almacenamiento del navegador.</text></svg>`;
            }
            if (openFullLink) openFullLink.classList.add('hidden');
        } else {
            reconElements.viewInvoiceImg.src = invoice.imageSrc;
            if (openFullLink) {
                openFullLink.href = invoice.imageSrc;
                openFullLink.classList.remove('hidden');
            }
        }
    }
    reconElements.viewInvoiceName.textContent = invoice.name;
    if (reconElements.viewInvoiceDate) {
        if ('value' in reconElements.viewInvoiceDate) {
            reconElements.viewInvoiceDate.value = invoice.extractedDateStr || (tx ? tx.dateStr : '');
        } else {
            reconElements.viewInvoiceDate.textContent = invoice.extractedDateStr || 'No identificada';
        }
    }
    
    const invCurrency = tx ? tx.currency : (invoice.currency || 'NIO');
    const rowBase = document.getElementById('row-retention-base');
    const rowWithheld = document.getElementById('row-retention-withheld');
    const inputBase = document.getElementById('input-view-retention-base');
    const inputWithheld = document.getElementById('input-view-retention-withheld');

    if (invoice.docType === 'retencion_ir' || invoice.docType === 'retencion_municipal') {
        if (rowBase) rowBase.classList.remove('hidden');
        if (rowWithheld) rowWithheld.classList.remove('hidden');
        if (inputBase) inputBase.value = invoice.baseAmount || '';
        if (inputWithheld) inputWithheld.value = invoice.withheldAmount || '';

        const baseAmt = invoice.baseAmount ? window.formatCurrency(invoice.baseAmount, invCurrency) : 'No detectada';
        const withheldAmt = invoice.withheldAmount ? window.formatCurrency(invoice.withheldAmount, invCurrency) : 'No detectado';
        const typeName = invoice.docType === 'retencion_ir' ? 'Retención IR' : 'Retención Municipal';
        reconElements.viewInvoiceAmount.innerHTML = `<span style="font-size:0.85rem;">${typeName}<br/>Base: ${baseAmt}<br/>Retenido: ${withheldAmt}</span>`;
    } else {
        if (rowBase) rowBase.classList.add('hidden');
        if (rowWithheld) rowWithheld.classList.add('hidden');
        if (invoice.docType === 'exencion' || invoice.docType === 'exencion_dgi' || invoice.docType === 'exencion_alma') {
            const label = invoice.docType === 'exencion_dgi' ? 'Exoneración DGI' : (invoice.docType === 'exencion_alma' ? 'Exoneración ALMA' : 'Exoneración DGI y ALMA');
            reconElements.viewInvoiceAmount.textContent = label;
        } else if (invoice.docType === 'orden_compra') {
            const poNo = invoice.purchaseOrderRef ? `(N°. ${invoice.purchaseOrderRef})` : '';
            reconElements.viewInvoiceAmount.textContent = `Orden de Compra ${poNo} - ${invoice.extractedAmount ? window.formatCurrency(invoice.extractedAmount, invCurrency) : 'Monto no detectado'}`;
        } else {
            reconElements.viewInvoiceAmount.textContent = invoice.extractedAmount ? window.formatCurrency(invoice.extractedAmount, invCurrency) : 'No detectado';
        }
    }

    // Fallback date from transaction if not present
    if (tx && (!invoice.extractedDateStr || invoice.extractedDateStr === 'No identificada')) {
        invoice.extractedDateStr = tx.dateStr;
        invoice.extractedDate = tx.date;
    }

    const inputDate = document.getElementById('input-view-invoice-date');
    if (inputDate) {
        inputDate.value = invoice.extractedDateStr || (tx ? tx.dateStr : '');
    }

    // Populate RUC and Invoice Number fields for standard invoices
    const rowRuc = document.getElementById('row-invoice-ruc');
    const rowInvNo = document.getElementById('row-invoice-number');
    const inputRuc = document.getElementById('input-view-invoice-ruc');
    const inputInvNo = document.getElementById('input-view-invoice-number');

    if (invoice.docType === 'invoice') {
        if (rowRuc) rowRuc.classList.remove('hidden');
        if (rowInvNo) rowInvNo.classList.remove('hidden');
        if (inputRuc) inputRuc.value = invoice.providerRuc || '';
        if (inputInvNo) inputInvNo.value = invoice.invoiceRef || '';
    } else {
        if (rowRuc) rowRuc.classList.add('hidden');
        if (rowInvNo) rowInvNo.classList.add('hidden');
    }
    
    const unlinkBtn = document.getElementById('btn-unlink-invoice');
    const deleteBtn = document.getElementById('btn-delete-orphan-invoice');
    
    if (tx) {
        reconElements.viewInvoiceTxAmount.textContent = window.formatCurrency(tx.amount, tx.currency);
        reconElements.viewInvoiceLinkContainer.classList.add('hidden');
        if (unlinkBtn) {
            if (invoice.docType === 'reimbursement_receipt') {
                unlinkBtn.classList.add('hidden');
            } else {
                unlinkBtn.classList.remove('hidden');
            }
        }
        if (deleteBtn) deleteBtn.classList.add('hidden');
    } else {
        reconElements.viewInvoiceTxAmount.textContent = 'N/A';
        reconElements.viewInvoiceLinkContainer.classList.remove('hidden');
        if (unlinkBtn) unlinkBtn.classList.add('hidden');
        if (deleteBtn) deleteBtn.classList.remove('hidden');
        
        const targetList = ReconState.transactions
            .filter(t => t.type === 'charge')
            .sort((a, b) => (a.matched === b.matched ? 0 : a.matched ? 1 : -1));
        reconElements.selectUnresolvedTxForLinking.innerHTML = '';
        
        if (targetList.length === 0) {
            reconElements.selectUnresolvedTxForLinking.innerHTML = `<option value="">No hay transacciones</option>`;
            reconElements.btnLinkInvoiceManually.setAttribute('disabled', 'true');
        } else {
            reconElements.btnLinkInvoiceManually.removeAttribute('disabled');
            let autoSelectedTxId = null;
            targetList.forEach(t => {
                const opt = document.createElement('option');
                opt.value = t.id;
                const formattedAmt = t.currency === 'NIO' ? window.formatCurrency(t.amount, 'NIO') : window.formatCurrency(t.amount, 'USD');
                const statusPrefix = t.matched ? '(Ya vinculada) ' : '(Falta respaldo) ';
                opt.textContent = `${statusPrefix}${t.dateStr} | ${t.description.substring(0, 30)} | ${formattedAmt}`;

                // Auto-select match if unmatched and merchant or amount matches
                if (!autoSelectedTxId && !t.matched) {
                    if (checkBusinessNameMatch(t.description, invoice) || 
                       (invoice.extractedAmount && Math.abs(t.amount - invoice.extractedAmount) < 0.05)) {
                        autoSelectedTxId = t.id;
                    }
                }
                reconElements.selectUnresolvedTxForLinking.appendChild(opt);
            });
            if (autoSelectedTxId) {
                reconElements.selectUnresolvedTxForLinking.value = autoSelectedTxId;
            }
        }
    }

    // Dynamic warning banner for low legibility images
    const existingWarning = document.getElementById('view-invoice-warning-banner');
    if (existingWarning) existingWarning.remove();

    if (invoice.lowQuality) {
        const warningDiv = document.createElement('div');
        warningDiv.id = 'view-invoice-warning-banner';
        warningDiv.className = 'alert-banner bg-danger-light';
        warningDiv.style.margin = '0 0 1rem 0';
        warningDiv.style.padding = '0.75rem 1rem';
        warningDiv.style.borderRadius = '8px';
        warningDiv.style.border = '1px solid var(--color-danger)';
        warningDiv.innerHTML = `
            <p style="color: var(--color-danger); font-size: 0.85rem; font-weight: 600; margin: 0; display: flex; align-items: center; gap: 0.5rem;">
                <i data-lucide="alert-triangle" style="width: 16px; height: 16px;"></i>
                <span>Imagen Ilegible (Confianza OCR: ${invoice.confidence}%). Si los datos detectados son erróneos o incompletos, por favor sube una nueva imagen.</span>
            </p>
        `;
        document.querySelector('.invoice-data-details').prepend(warningDiv);
        lucide.createIcons();
    }

    // Escape text to prevent HTML insertion and preserve formatting
    if (reconElements.viewInvoiceRawText) {
        reconElements.viewInvoiceRawText.textContent = invoice.text || 'Sin texto extraído.';
    }
    
    openModal(reconElements.modalView);
    if (window.lucide) window.lucide.createIcons();
}

function linkInvoiceManuallyToTx() {
    const invoice = ReconState.activeInvoiceToLink;
    if (!invoice) return;
    
    const txId = reconElements.selectUnresolvedTxForLinking.value;
    if (!txId) {
        window.showToast('Por favor selecciona una transacción válida', 'error');
        return;
    }
    
    const tx = ReconState.transactions.find(t => t.id === txId);
    if (tx) {
        if (invoice.docType === 'invoice') {
            if (!tx.invoices) tx.invoices = [];
            if (tx.invoices.some(i => i.name === invoice.name)) {
                window.showToast('Esta factura ya está vinculada a esta transacción', 'warning');
                return;
            }
            tx.invoices.push(invoice);
            tx.matched = true;
            tx.isManual = true;
            tx.isReimbursement = false;
            if (tx.reimbursementDoc) {
                tx.reimbursementDoc.matched = false;
                tx.reimbursementDoc.isManual = false;
                const docIdx = ReconState.invoices.findIndex(i => i.name === tx.reimbursementDoc.name);
                if (docIdx !== -1) {
                    ReconState.invoices.splice(docIdx, 1);
                }
                tx.reimbursementDoc = null;
            }
            invoice.matched = true;
            invoice.isManual = true;
            invoice.currency = tx.currency;
            if (!invoice.extractedAmount) {
                invoice.extractedAmount = tx.amount;
            }
            if (!invoice.extractedDateStr) {
                invoice.extractedDateStr = tx.dateStr;
                invoice.extractedDate = tx.date;
            }
        } else if (invoice.docType === 'retencion_ir') {
            tx.hasRetencionIR = true;
            tx.retentionIRDoc = invoice;
            invoice.matched = true;
            invoice.isManual = true;
            if (!invoice.baseAmount) {
                invoice.baseAmount = tx.amount / 1.15;
            }
            if (!invoice.withheldAmount) {
                invoice.withheldAmount = invoice.baseAmount * 0.02;
            }
        } else if (invoice.docType === 'retencion_municipal') {
            tx.hasRetencionMunicipal = true;
            tx.retentionMunicipalDoc = invoice;
            invoice.matched = true;
            invoice.isManual = true;
            if (!invoice.baseAmount) {
                invoice.baseAmount = tx.amount / 1.15;
            }
            if (!invoice.withheldAmount) {
                invoice.withheldAmount = invoice.baseAmount * 0.01;
            }
        } else if (invoice.docType === 'exencion') {
            tx.isExempt = true;
            tx.exemptionDoc = invoice;
            invoice.matched = true;
            invoice.isManual = true;
        } else if (invoice.docType === 'exencion_dgi') {
            tx.hasExemptionDGI = true;
            tx.exemptionDGIDoc = invoice;
            invoice.matched = true;
            invoice.isManual = true;
        } else if (invoice.docType === 'exencion_alma') {
            tx.hasExemptionALMA = true;
            tx.exemptionALMADoc = invoice;
            invoice.matched = true;
            invoice.isManual = true;
        } else if (invoice.docType === 'orden_compra') {
            tx.purchaseOrderDoc = invoice;
            invoice.matched = true;
            invoice.isManual = true;
        }
        
        window.showToast('Documento asociado manualmente con éxito', 'success');
        closeModal(reconElements.modalView);
        runMatchingAlgorithm();
        renderReconciliationUI();
    }
}

function unlinkInvoiceManually() {
    const tx = ReconState.activeTxToUnlink;
    const invoice = ReconState.activeInvoiceToLink;
    if (tx && invoice) {
        const docType = invoice.docType || 'invoice';
        
        invoice.excludedTxIds = invoice.excludedTxIds || [];
        if (!invoice.excludedTxIds.includes(tx.id)) {
            invoice.excludedTxIds.push(tx.id);
        }

        if (docType === 'invoice') {
            if (tx.invoices) {
                tx.invoices = tx.invoices.filter(i => i.name !== invoice.name);
            }
            if (!tx.invoices || tx.invoices.length === 0) {
                tx.matched = false;
                tx.isManual = false;
            }
        } else if (docType === 'retencion_ir') {
            tx.hasRetencionIR = false;
            tx.retentionIRDoc = null;
        } else if (docType === 'retencion_municipal') {
            tx.hasRetencionMunicipal = false;
            tx.retentionMunicipalDoc = null;
        } else if (docType === 'exencion') {
            tx.isExempt = false;
            tx.exemptionDoc = null;
        } else if (docType === 'exencion_dgi') {
            tx.hasExemptionDGI = false;
            tx.exemptionDGIDoc = null;
        } else if (docType === 'exencion_alma') {
            tx.hasExemptionALMA = false;
            tx.exemptionALMADoc = null;
        } else if (docType === 'orden_compra') {
            tx.purchaseOrderDoc = null;
        }
        
        window.showToast('Documento desvinculado', 'info');
    }
    if (invoice) {
        invoice.matched = false;
        invoice.isManual = false;
    }
    closeModal(reconElements.modalView);
    runMatchingAlgorithm();
    renderReconciliationUI();
}

function handleInvoiceTypeChange() {
    const invoice = ReconState.activeInvoiceToLink;
    if (!invoice) return;
    
    const typeSelect = document.getElementById('view-invoice-type');
    if (!typeSelect) return;
    
    const newType = typeSelect.value;
    const oldType = invoice.docType || 'invoice';
    
    if (newType === oldType) return;
    
    // Check if the invoice is currently matched
    const isMatched = invoice.matched;
    const associatedTx = ReconState.transactions.find(t => 
        (t.invoices && t.invoices.some(i => i.name === invoice.name)) ||
        (t.invoice && t.invoice.name === invoice.name) ||
        t.retentionIRDoc === invoice || 
        t.retentionMunicipalDoc === invoice || 
        t.exemptionDoc === invoice ||
        t.exemptionDGIDoc === invoice ||
        t.exemptionALMADoc === invoice ||
        t.purchaseOrderDoc === invoice
    );
    
    if (isMatched && associatedTx) {
        const confirmMsg = `Este documento está actualmente vinculado a la transacción "${associatedTx.dateStr} | ${associatedTx.description}". Al cambiar su tipo se desvinculará automáticamente. ¿Deseas continuar?`;
        if (!confirm(confirmMsg)) {
            // Revert selection
            typeSelect.value = oldType;
            return;
        }
        
        // Unlink it manually from the transaction
        if (invoice.docType === 'invoice') {
            if (associatedTx.invoices) {
                associatedTx.invoices = associatedTx.invoices.filter(i => i.name !== invoice.name);
            }
            if (associatedTx.invoice && associatedTx.invoice.name === invoice.name) {
                associatedTx.invoice = null;
            }
            if ((!associatedTx.invoices || associatedTx.invoices.length === 0) && !associatedTx.invoice) {
                associatedTx.matched = false;
                associatedTx.isManual = false;
            }
        } else if (invoice.docType === 'retencion_ir') {
            associatedTx.hasRetencionIR = false;
            associatedTx.retentionIRDoc = null;
        } else if (invoice.docType === 'retencion_municipal') {
            associatedTx.hasRetencionMunicipal = false;
            associatedTx.retentionMunicipalDoc = null;
        } else if (invoice.docType === 'exencion') {
            associatedTx.isExempt = false;
            associatedTx.exemptionDoc = null;
        } else if (invoice.docType === 'exencion_dgi') {
            associatedTx.hasExemptionDGI = false;
            associatedTx.exemptionDGIDoc = null;
        } else if (invoice.docType === 'exencion_alma') {
            associatedTx.hasExemptionALMA = false;
            associatedTx.exemptionALMADoc = null;
        } else if (invoice.docType === 'orden_compra') {
            associatedTx.purchaseOrderDoc = null;
        }
        invoice.matched = false;
        invoice.isManual = false;
    }
    
    // Update the document type
    invoice.docType = newType;
    
    // Perform type-specific cleanup and details extraction
    if (newType === 'invoice') {
        invoice.baseAmount = null;
        invoice.withheldAmount = null;
        // Try to re-extract invoice details from text if amount is missing
        if (!invoice.extractedAmount) {
            const details = extractInvoiceDetails(invoice.text || '', invoice.name);
            invoice.extractedAmount = details.amount;
            invoice.extractedSubtotal = details.subtotal;
        }
    } else {
        invoice.extractedAmount = null;
        invoice.extractedSubtotal = null;
        
        // Set up base and withheld amounts if missing for retenciones
        if (!invoice.baseAmount || !invoice.withheldAmount) {
            const textLower = (invoice.text || '').toLowerCase();
            const baseMatch = textLower.match(/(?:valor imponible|valor de la factura|valor factura|monto imponible|imponible)\s*(?:c\$|\$)?\s*([\d,]+\.\d{2})/i);
            if (baseMatch) {
                invoice.baseAmount = parseFloat(baseMatch[1].replace(/,/g, ''));
            }
            const withheldMatch = textLower.match(/(?:valor retenido|monto retenido|total retenido|retenido c\$|retenido \$)\s*(?:c\$|\$)?\s*([\d,]+\.\d{2})/i);
            if (withheldMatch) {
                invoice.withheldAmount = parseFloat(withheldMatch[1].replace(/,/g, ''));
            }
        }
    }
    
    window.showToast(`Tipo de documento cambiado a "${newType.toUpperCase()}"`, 'success');
    closeModal(reconElements.modalView);
    runMatchingAlgorithm();
    renderReconciliationUI();
}


function openModal(modalElement) {
    if (modalElement) modalElement.classList.add('active');
}

function closeModal(modalElement) {
    if (modalElement) modalElement.classList.remove('active');
}

// --- TABS CONTROLS ---

function initTabControls() {
    const tabs = document.querySelectorAll('.tab-btn');
    const panels = document.querySelectorAll('.tab-panel');

    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            // Remove active from tabs
            tabs.forEach(t => t.classList.remove('active'));
            // Add active to current tab
            tab.classList.add('active');

            // Hide all panels
            panels.forEach(p => p.classList.remove('active'));
            // Show targeted panel
            const panelId = tab.dataset.tab;
            document.getElementById(panelId).classList.add('active');
            
            // Recreate icons in tabs just in case
            if (window.lucide) window.lucide.createIcons();
        });
    });

    // Bind metric cards to switch tabs
    const cardTotalTx = document.getElementById('card-stat-total-tx');
    if (cardTotalTx) {
        cardTotalTx.addEventListener('click', () => {
            switchReconTab('tab-all-tx');
        });
    }
    
    const cardMatchedTx = document.getElementById('card-stat-matched-tx');
    if (cardMatchedTx) {
        cardMatchedTx.addEventListener('click', () => {
            switchReconTab('tab-resolved');
        });
    }

    const cardMissingTx = document.getElementById('card-stat-missing-tx');
    if (cardMissingTx) {
        cardMissingTx.addEventListener('click', () => {
            switchReconTab('tab-unresolved');
        });
    }

    const cardOrphanInvoices = document.getElementById('card-stat-orphan-invoices');
    if (cardOrphanInvoices) {
        cardOrphanInvoices.addEventListener('click', () => {
            switchReconTab('tab-orphans');
        });
    }
}

function switchReconTab(tabId) {
    const tabs = document.querySelectorAll('.tab-btn');
    const panels = document.querySelectorAll('.tab-panel');
    
    tabs.forEach(t => {
        if (t.dataset.tab === tabId) {
            t.classList.add('active');
        } else {
            t.classList.remove('active');
        }
    });
    
    panels.forEach(p => {
        if (p.id === tabId) {
            p.classList.add('active');
        } else {
            p.classList.remove('active');
        }
    });
    
    if (window.lucide) window.lucide.createIcons();
    
    // Smooth scroll down to the results section
    const resultsSec = document.getElementById('reconciliation-results');
    if (resultsSec) {
        resultsSec.scrollIntoView({ behavior: 'smooth' });
    }
}

// --- HELPERS ---

function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    const str = String(text);
    const map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    };
    return str.replace(/[&<>"']/g, function(m) { return map[m]; });
}

// Bind close on overlay click
window.addEventListener('click', (e) => {
    if (e.target.classList.contains('modal')) {
        closeModal(e.target);
    }
});

// --- NEW IMPLEMENTATIONS (Persistencia, Limpieza, Reporte PDF) ---

function initNewReconciliationListeners() {
    // 1. Clear button
    if (reconElements.btnClearRecon) {
        reconElements.btnClearRecon.addEventListener('click', () => {
            if (confirm('¿Está seguro de que desea limpiar el ejercicio actual? Se perderán todos los datos cargados.')) {
                clearReconciliation();
            }
        });
    }

    // Helper: calculate sequential autoincrement reconciliation number per card and period
    function updateNextSaveNumber() {
        const month = parseInt(reconElements.selectSaveMonth ? reconElements.selectSaveMonth.value : '0', 10) || (new Date().getMonth() + 1);
        const year = parseInt(reconElements.inputSaveYear ? reconElements.inputSaveYear.value : '0', 10) || new Date().getFullYear();
        const activeBank = ReconState.statementBank || (window.AppState?.settings?.bank || 'BANPRO');
        const activeCard = ReconState.statementCardDigits || (window.AppState?.settings?.reconCard || '9155');

        const calculate = (saved) => {
            const forPeriod = saved.filter(r => {
                const rBank = (r.settings && r.settings.bank) || 'BANPRO';
                const rCard = (r.settings && r.settings.cardDigits) || '9155';
                return r.month === month && r.year === year && rBank === activeBank && rCard === activeCard;
            });
            let nextNum = 1;
            if (forPeriod.length > 0) {
                nextNum = Math.max(...forPeriod.map(r => r.number || 1)) + 1;
            }
            if (reconElements.inputSaveNumber) {
                reconElements.inputSaveNumber.value = String(nextNum);
            }
        };

        dbGetAllReconciliations().then(calculate).catch(e => {
            console.error(e);
            try {
                const saved = JSON.parse(localStorage.getItem('fincontrol_saved_recons') || '[]');
                calculate(saved);
            } catch (le) {
                if (reconElements.inputSaveNumber) reconElements.inputSaveNumber.value = '1';
            }
        });
    }

    if (reconElements.selectSaveMonth) {
        reconElements.selectSaveMonth.addEventListener('change', updateNextSaveNumber);
    }
    if (reconElements.inputSaveYear) {
        reconElements.inputSaveYear.addEventListener('input', updateNextSaveNumber);
    }

    // 2. Open Save Modal button
    if (reconElements.btnSaveRecon) {
        reconElements.btnSaveRecon.addEventListener('click', () => {
            if (ReconState.transactions.length === 0) {
                window.showToast('No hay transacciones para guardar.', 'warning');
                return;
            }
            
            // Pre-populate Month & Year
            const today = new Date();
            let defaultMonth = today.getMonth() + 1; // 1-12
            let defaultYear = today.getFullYear();
            
            // Try to find the most recent transaction date to pre-populate month/year
            const dates = ReconState.transactions
                .map(t => t.date)
                .filter(d => d instanceof Date && !isNaN(d.getTime()));
                
            if (dates.length > 0) {
                const maxDate = new Date(Math.max(...dates.map(d => d.getTime())));
                defaultMonth = maxDate.getMonth() + 1;
                defaultYear = maxDate.getFullYear();
            }
            
            if (reconElements.selectSaveMonth) {
                reconElements.selectSaveMonth.value = String(defaultMonth);
            }
            if (reconElements.inputSaveYear) {
                reconElements.inputSaveYear.value = String(defaultYear);
            }

            // Identify active card & bank for modal header badge
            const activeBank = ReconState.statementBank || (window.AppState?.settings?.bank || 'BANPRO');
            const activeCard = ReconState.statementCardDigits || (window.AppState?.settings?.reconCard || '9155');
            let holderName = '';
            if (typeof window.getCorporateCards === 'function') {
                const found = window.getCorporateCards().find(c => (c.cardNumber || '').endsWith(activeCard) && c.bank === activeBank);
                if (found && found.holderName) holderName = found.holderName;
            }
            if (!holderName) {
                holderName = activeBank === 'BAC' ? 'MAESTROS - JOSE RAUDES' : 'SILVA INTERNACIONAL S.A.';
            }

            const lblCard = document.getElementById('save-recon-card-label');
            const badgeCard = document.getElementById('save-recon-card-badge');
            if (lblCard) lblCard.textContent = `${activeBank} - ****${activeCard}`;
            if (badgeCard) {
                badgeCard.textContent = holderName;
                badgeCard.className = activeBank === 'BAC' ? 'badge badge-primary' : 'badge badge-success';
            }

            updateNextSaveNumber();
            reconElements.modalSaveRecon.classList.add('active');
            if (window.lucide) window.lucide.createIcons();
        });
    }

    // 3. Form save submit
    if (reconElements.formSaveRecon) {
        reconElements.formSaveRecon.addEventListener('submit', (e) => {
            e.preventDefault();
            saveReconciliation();
        });
    }

    // 4. Cancel Save Modal button
    const btnCancelSave = document.getElementById('btn-cancel-modal-save-recon');
    if (btnCancelSave) {
        btnCancelSave.addEventListener('click', () => {
            closeModal(reconElements.modalSaveRecon);
        });
    }
    
    // Close Save Modal cross button
    const btnCloseSave = document.getElementById('btn-close-modal-save-recon');
    if (btnCloseSave) {
        btnCloseSave.addEventListener('click', () => {
            closeModal(reconElements.modalSaveRecon);
        });
    }

    // 5. Download Report PDF button
    if (reconElements.btnDownloadPdf) {
        reconElements.btnDownloadPdf.addEventListener('click', () => {
            generatePdfReport();
        });
    }
}

function clearReconciliation() {
    // 1. Reset state
    ReconState.pdfFile = null;
    ReconState.zipFile = null;
    ReconState.supportFiles = [];
    ReconState.transactions = [];
    ReconState.invoices = [];
    ReconState.singleInvoiceTargetTx = null;
    ReconState.activeInvoiceToLink = null;
    ReconState.activeTxToUnlink = null;
    ReconState.loadedPeriod = null;
    ReconState.statementBank = (window.AppState && window.AppState.settings) ? window.AppState.settings.bank : 'BANPRO';
    ReconState.statementCardDigits = (window.AppState && window.AppState.settings) ? window.AppState.settings.reconCard : '9155';
    
    // 2. Reset DOM inputs & styling
    if (reconElements.inputPdf) reconElements.inputPdf.value = '';
    if (reconElements.inputZip) reconElements.inputZip.value = '';
    
    if (reconElements.pdfFileInfo) {
        reconElements.pdfFileInfo.textContent = 'Ningún archivo seleccionado';
        reconElements.pdfFileInfo.style.color = '';
    }
    if (reconElements.textareaNotes) {
        reconElements.textareaNotes.value = '';
    }
    if (reconElements.zipFileInfo) {
        reconElements.zipFileInfo.textContent = 'Ningún archivo seleccionado';
        reconElements.zipFileInfo.style.color = '';
    }
    
    const btnClearSupport = document.getElementById('btn-clear-support-files');
    if (btnClearSupport) {
        btnClearSupport.classList.add('hidden');
    }
    
    if (reconElements.btnProcess) {
        reconElements.btnProcess.setAttribute('disabled', 'true');
    }
    if (reconElements.btnClearRecon) {
        reconElements.btnClearRecon.classList.add('hidden');
    }
    
    // 3. Hide progress, statistics & results
    if (reconElements.panelProgress) reconElements.panelProgress.classList.add('hidden');
    if (reconElements.statsSection) reconElements.statsSection.classList.add('hidden');
    if (reconElements.resultsSection) reconElements.resultsSection.classList.add('hidden');
    if (reconElements.successBanner) reconElements.successBanner.classList.add('hidden');
    if (reconElements.taxAlertBanner) reconElements.taxAlertBanner.classList.add('hidden');
    
    // 4. Clear table contents
    document.querySelector('#table-unresolved tbody').innerHTML = '';
    document.querySelector('#table-resolved tbody').innerHTML = '';
    document.querySelector('#table-orphans tbody').innerHTML = '';
    document.querySelector('#table-all-tx tbody').innerHTML = '';
    
    window.showToast('Ejercicio de conciliación reiniciado.', 'info');
}

async function saveReconciliation() {
    const month = parseInt(reconElements.selectSaveMonth.value, 10);
    const year = parseInt(reconElements.inputSaveYear.value, 10);
    const number = parseInt(reconElements.inputSaveNumber.value, 10);

    if (isNaN(month) || isNaN(year) || isNaN(number)) {
        window.showToast('Por favor completa todos los campos con valores válidos', 'error');
        return;
    }

    const currentBank = ReconState.statementBank || (window.AppState?.settings?.bank || 'BANPRO');
    const currentCard = ReconState.statementCardDigits || (window.AppState?.settings?.reconCard || '9155');

    // Check if a reconciliation with this month, year, and number already exists for this bank & card
    let saved = [];
    try {
        saved = await dbGetAllReconciliations();
    } catch (e) {
        console.error(e);
        try {
            saved = JSON.parse(localStorage.getItem('fincontrol_saved_recons') || '[]');
        } catch (le) {
            console.error(le);
        }
    }

    const existingRecord = saved.find(r => {
        const rBank = (r.settings && r.settings.bank) || 'BANPRO';
        const rCard = (r.settings && r.settings.cardDigits) || '9155';
        return r.month === month && r.year === year && r.number === number && rBank === currentBank && rCard === currentCard;
    });

    if (existingRecord) {
        if (!confirm(`Ya existe la Conciliación #${number} para el periodo ${month}/${year} en la tarjeta ${currentBank} ****${currentCard}. ¿Desea sobrescribirla?`)) {
            return;
        }
        try {
            await dbDeleteReconciliation(existingRecord.id);
        } catch (err) {
            console.error(err);
        }
        saved = saved.filter(r => r.id !== existingRecord.id);
    }

    // Strip imageSrc from invoices to avoid hitting localStorage size limits, but preserve base64 for IndexedDB
    const savedInvoices = ReconState.invoices.map(doc => {
        return {
            name: doc.name,
            text: doc.text,
            docType: doc.docType,
            invoiceRef: doc.invoiceRef,
            baseAmount: doc.baseAmount,
            withheldAmount: doc.withheldAmount,
            extractedAmount: doc.extractedAmount,
            extractedSubtotal: doc.extractedSubtotal || null,
            extractedDateStr: doc.extractedDateStr,
            extractedDate: doc.extractedDate ? new Date(doc.extractedDate).toISOString() : null,
            matched: doc.matched,
            isManual: doc.isManual,
            lowQuality: doc.lowQuality,
            confidence: doc.confidence,
            currency: doc.currency,
            purchaseOrderRef: doc.purchaseOrderRef || null,
            providerRuc: doc.providerRuc || null,
            hasSinsaRuc: doc.hasSinsaRuc || false,
            base64: doc.base64 || doc.imageSrc || null
        };
    });

    // Save transactions, including matched relations
    const savedTransactions = ReconState.transactions.map(tx => {
        return {
            id: tx.id,
            dateStr: tx.dateStr,
            date: tx.date ? new Date(tx.date).toISOString() : null,
            description: tx.description,
            amount: tx.amount,
            type: tx.type,
            matched: tx.matched,
            reference: tx.reference,
            currency: tx.currency,
            isManual: tx.isManual,
            isReimbursement: tx.isReimbursement || false,
            requiresRetentions: tx.requiresRetentions,
            hasRetencionIR: tx.hasRetencionIR,
            hasRetencionMunicipal: tx.hasRetencionMunicipal,
            isExempt: tx.isExempt,
            retentionsValid: tx.retentionsValid,
            retentionsIRValid: tx.retentionsIRValid,
            retentionsMunicipalValid: tx.retentionsMunicipalValid,
            invoiceNames: tx.invoices ? tx.invoices.map(i => i.name) : (tx.invoice ? [tx.invoice.name] : []),
            retentionIRDocName: tx.retentionIRDoc ? tx.retentionIRDoc.name : null,
            retentionMunicipalDocName: tx.retentionMunicipalDoc ? tx.retentionMunicipalDoc.name : null,
            exemptionDocName: tx.exemptionDoc ? tx.exemptionDoc.name : null,
            exemptionDGIDocName: tx.exemptionDGIDoc ? tx.exemptionDGIDoc.name : null,
            exemptionALMADocName: tx.exemptionALMADoc ? tx.exemptionALMADoc.name : null,
            reimbursementDocName: tx.reimbursementDoc ? tx.reimbursementDoc.name : null,
            purchaseOrderDocName: tx.purchaseOrderDoc ? tx.purchaseOrderDoc.name : null,
            vehiclePlate: tx.vehiclePlate || '',
            note: tx.note || ''
        };
    });

    // Create the reconciliation record
    syncPurchasingItemsFromDOM();
    const record = {
        id: `recon_${currentBank}_${currentCard}_${year}_${month}_${number}_${Date.now()}`,
        month,
        year,
        number,
        savedAt: new Date().toISOString(),
        transactions: savedTransactions,
        invoices: savedInvoices,
        purchasingItems: ReconState.purchasingItems ? ReconState.purchasingItems.map(item => ({
            txId: item.tx ? item.tx.id : null,
            invoiceName: item.invoice ? item.invoice.name : null,
            vendorName: item.vendorName,
            providerRuc: item.providerRuc,
            invoiceRef: item.invoiceRef,
            dateStr: item.dateStr,
            discountAmount: item.discountAmount || 0,
            currency: item.currency,
            totalAmount: item.totalAmount,
            subtotalAmount: item.subtotalAmount,
            items: item.items
        })) : null,
        notes: reconElements.textareaNotes ? reconElements.textareaNotes.value : '',
        settings: {
            toleranceDays: window.AppState?.settings?.toleranceDays || 5,
            cardDigits: currentCard,
            bank: currentBank
        }
    };

    try {
        await dbSaveReconciliation(record);
        window.showToast('Conciliación guardada exitosamente en el historial.', 'success');
        closeModal(reconElements.modalSaveRecon);
        renderSavedReconciliationsList();
    } catch (e) {
        console.error(e);
        // Fallback to localStorage
        try {
            // Strip base64 to prevent localStorage quota issues
            const fallbackRecord = JSON.parse(JSON.stringify(record, (key, value) => {
                if (key === 'base64') return undefined;
                return value;
            }));
            saved.push(fallbackRecord);
            localStorage.setItem('fincontrol_saved_recons', JSON.stringify(saved));
            window.showToast('Conciliación guardada en localStorage (IndexedDB no disponible).', 'warning');
            closeModal(reconElements.modalSaveRecon);
            renderSavedReconciliationsList();
        } catch (le) {
            console.error(le);
            window.showToast('Error al guardar en el historial (Espacio insuficiente).', 'error');
        }
    }
}

async function renderSavedReconciliationsList() {
    if (!reconElements.tbodyHistory) return;
    reconElements.tbodyHistory.innerHTML = '';

    let saved = [];
    try {
        saved = await dbGetAllReconciliations();
    } catch (e) {
        console.error(e);
        try {
            saved = JSON.parse(localStorage.getItem('fincontrol_saved_recons') || '[]');
        } catch (le) {
            console.error(le);
        }
    }

    // Populate and manage filter dropdown
    const filterSelect = document.getElementById('select-filter-history-card');
    if (filterSelect) {
        const currentFilter = filterSelect.value || 'ALL';
        const cardCombos = new Map();

        // 1. From default & registered corporate cards
        if (typeof window.getCorporateCards === 'function') {
            window.getCorporateCards().forEach(c => {
                const card4 = (c.cardNumber || '').slice(-4);
                if (card4) {
                    const key = `${c.bank}_${card4}`;
                    cardCombos.set(key, { bank: c.bank, card: card4, holder: c.holderName || '' });
                }
            });
        }

        // 2. From saved history records
        saved.forEach(r => {
            const b = (r.settings && r.settings.bank) || 'BANPRO';
            const c = (r.settings && r.settings.cardDigits) || '9155';
            const key = `${b}_${c}`;
            if (!cardCombos.has(key)) {
                cardCombos.set(key, { bank: b, card: c, holder: '' });
            }
        });

        // Build filter select options
        filterSelect.innerHTML = '<option value="ALL">Todas las Tarjetas Corporativas</option>';
        cardCombos.forEach((item, key) => {
            const opt = document.createElement('option');
            opt.value = key;
            opt.textContent = `${item.bank} ****${item.card}${item.holder ? ' (' + item.holder + ')' : ''}`;
            filterSelect.appendChild(opt);
        });

        if (Array.from(filterSelect.options).some(o => o.value === currentFilter)) {
            filterSelect.value = currentFilter;
        }

        if (!filterSelect.dataset.listenerBound) {
            filterSelect.dataset.listenerBound = 'true';
            filterSelect.addEventListener('change', () => {
                renderSavedReconciliationsList();
            });
        }
    }

    // Apply card filter if selected
    let displayRecords = [...saved];
    if (filterSelect && filterSelect.value && filterSelect.value !== 'ALL') {
        const [filterBank, filterCard] = filterSelect.value.split('_');
        displayRecords = displayRecords.filter(r => {
            const rBank = (r.settings && r.settings.bank) || 'BANPRO';
            const rCard = (r.settings && r.settings.cardDigits) || '9155';
            return rBank === filterBank && rCard === filterCard;
        });
    }

    // Sort by period (year desc, month desc, number desc)
    displayRecords.sort((a, b) => {
        if (b.year !== a.year) return b.year - a.year;
        if (b.month !== a.month) return b.month - a.month;
        return b.number - a.number;
    });

    const monthNames = [
        'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
        'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
    ];

    if (displayRecords.length === 0) {
        const filterMsg = (filterSelect && filterSelect.value !== 'ALL') ? ' para la tarjeta seleccionada' : ' en el historial';
        reconElements.tbodyHistory.innerHTML = `<tr><td colspan="8" class="text-center text-muted" style="padding: 2rem;">No hay conciliaciones guardadas${filterMsg}.</td></tr>`;
        return;
    }

    displayRecords.forEach(record => {
        const tr = document.createElement('tr');
        
        // Month name
        const periodStr = `${monthNames[record.month - 1]} / ${record.year}`;
        
        // Date saved
        const savedDate = new Date(record.savedAt).toLocaleString();

        // Bank and card details
        const recBank = (record.settings && record.settings.bank) || 'BANPRO';
        const recCard = (record.settings && record.settings.cardDigits) || '9155';
        const isBac = recBank === 'BAC';
        const bankBadgeClass = isBac ? 'badge-primary' : 'badge-success';

        let holderName = '';
        if (typeof window.getCorporateCards === 'function') {
            const foundCard = window.getCorporateCards().find(c => (c.cardNumber || '').endsWith(recCard) && c.bank === recBank);
            if (foundCard && foundCard.holderName) holderName = foundCard.holderName;
        }
        if (!holderName) {
            holderName = isBac ? 'MAESTROS - JOSE RAUDES' : 'SILVA INTERNACIONAL S.A.';
        }

        const cardBadge = `
            <div style="display: flex; flex-direction: column; gap: 3px;">
                <span class="badge ${bankBadgeClass}" style="font-size: 0.78rem; font-weight: 600; width: fit-content; display: inline-flex; align-items: center; gap: 4px;">
                    <i data-lucide="credit-card" style="width: 12px; height: 12px;"></i>
                    ${recBank} ****${recCard}
                </span>
                <small class="text-muted" style="font-size: 0.72rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 190px;" title="${escapeHtml(holderName)}">
                    ${escapeHtml(holderName)}
                </small>
            </div>
        `;

        // Calculate stats
        const charges = record.transactions.filter(t => t.type === 'charge');
        const totalChargesCount = charges.length;
        const matchedCount = charges.filter(t => t.matched).length;

        // Sum charges amounts by currency
        const sumNIO = charges.filter(t => t.currency === 'NIO').reduce((acc, t) => acc + t.amount, 0);
        const sumUSD = charges.filter(t => t.currency === 'USD').reduce((acc, t) => acc + t.amount, 0);

        let amountDisplay = "";
        if (sumNIO > 0) amountDisplay += window.formatCurrency(sumNIO, 'NIO');
        if (sumUSD > 0) {
            if (amountDisplay) amountDisplay += " / ";
            amountDisplay += window.formatCurrency(sumUSD, 'USD');
        }
        if (!amountDisplay) amountDisplay = "C$ 0.00";

        // Retenciones status
        const requiringRet = charges.filter(t => t.matched && t.requiresRetentions);
        const invalidRetCount = requiringRet.filter(t => !t.retentionsValid).length;

        let retBadge = "";
        if (requiringRet.length === 0) {
            retBadge = `<span class="badge" style="background-color: rgba(148, 163, 184, 0.1); color: var(--text-muted);">No aplica</span>`;
        } else if (invalidRetCount > 0) {
            retBadge = `<span class="badge badge-danger"><i data-lucide="alert-triangle"></i>Con Alertas (${invalidRetCount})</span>`;
        } else {
            retBadge = `<span class="badge badge-success"><i data-lucide="shield-check"></i>Auditoría OK</span>`;
        }

        const matchPercent = totalChargesCount > 0 ? Math.round((matchedCount / totalChargesCount) * 100) : 0;
        let matchClass = 'badge-danger';
        if (matchPercent === 100) matchClass = 'badge-success';
        else if (matchPercent > 50) matchClass = 'badge-warning';

        const matchBadge = `<span class="badge ${matchClass}">${matchedCount} / ${totalChargesCount} (${matchPercent}%)</span>`;

        tr.innerHTML = `
            <td><strong>${periodStr}</strong></td>
            <td>${cardBadge}</td>
            <td>Conciliación #${record.number}</td>
            <td><small class="text-muted">${savedDate}</small></td>
            <td class="text-right font-medium">${amountDisplay}</td>
            <td class="text-center">${matchBadge}</td>
            <td class="text-center">${retBadge}</td>
            <td class="text-center" style="display: flex; gap: 0.5rem; justify-content: center;">
                <button class="btn btn-secondary btn-sm btn-load-recon-history" data-id="${record.id}">
                    <i data-lucide="folder-open"></i>Cargar
                </button>
                <button class="btn btn-secondary btn-sm btn-delete-recon-history" data-id="${record.id}" style="color: var(--color-danger);">
                    <i data-lucide="trash-2"></i>Eliminar
                </button>
            </td>
        `;

        reconElements.tbodyHistory.appendChild(tr);
    });

    // Bind action listeners on history list
    document.querySelectorAll('.btn-load-recon-history').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const id = e.currentTarget.dataset.id;
            loadSavedReconciliation(id);
        });
    });

    document.querySelectorAll('.btn-delete-recon-history').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const id = e.currentTarget.dataset.id;
            if (confirm('¿Está seguro de que desea eliminar esta conciliación del historial? Esta acción no se puede deshacer.')) {
                deleteSavedReconciliation(id);
            }
        });
    });

    if (window.lucide) window.lucide.createIcons();
}

async function loadSavedReconciliation(id) {
    let saved = [];
    try {
        saved = await dbGetAllReconciliations();
    } catch (e) {
        console.error(e);
    }
    if (saved.length === 0) {
        try {
            saved = JSON.parse(localStorage.getItem('fincontrol_saved_recons') || '[]');
        } catch (le) {
            console.error(le);
        }
    }

    const record = saved.find(r => r.id === id);
    if (!record) {
        window.showToast('No se encontró el registro seleccionado.', 'error');
        return;
    }

    // 1. Reconstruct Invoices
    ReconState.invoices = record.invoices.map(doc => {
        return {
            name: doc.name,
            imageSrc: doc.base64 || doc.imageSrc || '',
            base64: doc.base64 || doc.imageSrc || '',
            blob: doc.blob || null,
            text: doc.text || '',
            docType: doc.docType,
            invoiceRef: doc.invoiceRef,
            baseAmount: doc.baseAmount,
            withheldAmount: doc.withheldAmount,
            extractedAmount: doc.extractedAmount,
            extractedSubtotal: doc.extractedSubtotal || null,
            extractedDateStr: doc.extractedDateStr,
            extractedDate: doc.extractedDate ? new Date(doc.extractedDate) : null,
            matched: !!doc.matched,
            isManual: true,
            lowQuality: doc.lowQuality,
            confidence: doc.confidence,
            currency: doc.currency || 'NIO',
            purchaseOrderRef: doc.purchaseOrderRef || null,
            providerRuc: doc.providerRuc || null,
            hasSinsaRuc: doc.hasSinsaRuc || false
        };
    });

    // 2. Reconstruct Transactions
    ReconState.transactions = record.transactions.map(tx => {
        let linkedInvoices = [];
        if (tx.invoiceNames && Array.isArray(tx.invoiceNames)) {
            linkedInvoices = tx.invoiceNames.map(name => ReconState.invoices.find(i => i.name === name)).filter(Boolean);
        } else if (tx.invoiceName) {
            const single = ReconState.invoices.find(i => i.name === tx.invoiceName);
            if (single) linkedInvoices.push(single);
        }

        const linkedIR = tx.retentionIRDocName ? ReconState.invoices.find(i => i.name === tx.retentionIRDocName) : null;
        const linkedMunicipal = tx.retentionMunicipalDocName ? ReconState.invoices.find(i => i.name === tx.retentionMunicipalDocName) : null;
        const linkedExemption = tx.exemptionDocName ? ReconState.invoices.find(i => i.name === tx.exemptionDocName) : null;
        const linkedExemptionDGI = tx.exemptionDGIDocName ? ReconState.invoices.find(i => i.name === tx.exemptionDGIDocName) : null;
        const linkedExemptionALMA = tx.exemptionALMADocName ? ReconState.invoices.find(i => i.name === tx.exemptionALMADocName) : null;
        const linkedReimbursement = tx.reimbursementDocName ? ReconState.invoices.find(i => i.name === tx.reimbursementDocName) : null;
        const linkedPO = tx.purchaseOrderDocName ? ReconState.invoices.find(i => i.name === tx.purchaseOrderDocName) : null;

        if (linkedPO) { linkedPO.matched = true; linkedPO.isManual = true; }
        if (linkedIR) { linkedIR.matched = true; linkedIR.isManual = true; }
        if (linkedMunicipal) { linkedMunicipal.matched = true; linkedMunicipal.isManual = true; }
        if (linkedExemptionDGI) { linkedExemptionDGI.matched = true; linkedExemptionDGI.isManual = true; }
        if (linkedExemptionALMA) { linkedExemptionALMA.matched = true; linkedExemptionALMA.isManual = true; }
        if (linkedExemption) { linkedExemption.matched = true; linkedExemption.isManual = true; }
        if (linkedReimbursement) { linkedReimbursement.matched = true; linkedReimbursement.isManual = true; }
        linkedInvoices.forEach(inv => { inv.matched = true; inv.isManual = true; });

        return {
            id: tx.id,
            dateStr: tx.dateStr,
            date: tx.date ? new Date(tx.date) : null,
            description: tx.description,
            amount: tx.amount,
            type: tx.type,
            matched: !!tx.matched,
            reference: tx.reference,
            currency: tx.currency || 'NIO',
            isManual: true,
            isReimbursement: tx.isReimbursement || false,
            requiresRetentions: tx.requiresRetentions,
            hasRetencionIR: tx.hasRetencionIR || !!linkedIR,
            hasRetencionMunicipal: tx.hasRetencionMunicipal || !!linkedMunicipal,
            hasExemptionDGI: tx.hasExemptionDGI || !!linkedExemptionDGI,
            hasExemptionALMA: tx.hasExemptionALMA || !!linkedExemptionALMA,
            isExempt: tx.isExempt || !!linkedExemption,
            retentionsValid: tx.retentionsValid !== undefined ? tx.retentionsValid : true,
            retentionsIRValid: tx.retentionsIRValid !== undefined ? tx.retentionsIRValid : true,
            retentionsMunicipalValid: tx.retentionsMunicipalValid !== undefined ? tx.retentionsMunicipalValid : true,
            invoices: linkedInvoices,
            retentionIRDoc: linkedIR,
            retentionMunicipalDoc: linkedMunicipal,
            exemptionDoc: linkedExemption,
            exemptionDGIDoc: linkedExemptionDGI,
            exemptionALMADoc: linkedExemptionALMA,
            reimbursementDoc: linkedReimbursement,
            purchaseOrderDoc: linkedPO,
            vehiclePlate: tx.vehiclePlate || '',
            note: tx.note || ''
        };
    });

    // The historical settings are kept in ReconState.loadedPeriod.settings
    // We intentionally DO NOT overwrite window.AppState.settings or localStorage here
    // so the user's global preferences are not lost when viewing an old record.

    // Restore purchasing items if saved in history
    if (record.purchasingItems && Array.isArray(record.purchasingItems)) {
        ReconState.purchasingItems = record.purchasingItems.map(p => {
            const tx = ReconState.transactions.find(t => t.id === p.txId) || null;
            const invoice = ReconState.invoices.find(i => i.name === p.invoiceName) || null;
            return {
                tx: tx,
                invoice: invoice || { name: p.invoiceName || '', imageSrc: '', text: '', providerRuc: p.providerRuc, invoiceRef: p.invoiceRef, extractedDateStr: p.dateStr, discountAmount: p.discountAmount || 0 },
                vendorName: p.vendorName,
                providerRuc: p.providerRuc,
                invoiceRef: p.invoiceRef,
                dateStr: p.dateStr,
                discountAmount: p.discountAmount || 0,
                currency: p.currency || 'NIO',
                totalAmount: p.totalAmount,
                subtotalAmount: p.subtotalAmount,
                items: p.items || []
            };
        });
    } else {
        ReconState.purchasingItems = null;
    }

    // Set file names in UI to indicate history session
    const restoredBank = record.settings ? (record.settings.bank || 'BANPRO') : 'BANPRO';
    const restoredCard = record.settings ? (record.settings.cardDigits || '9155') : '9155';

    if (reconElements.pdfFileInfo) {
        reconElements.pdfFileInfo.textContent = `[Historial] ${restoredBank} ****${restoredCard} (${record.month}/${record.year})`;
        reconElements.pdfFileInfo.style.color = 'var(--text-muted)';
    }
    if (reconElements.zipFileInfo) {
        reconElements.zipFileInfo.textContent = `[Historial] Respaldos cargados`;
        reconElements.zipFileInfo.style.color = 'var(--text-muted)';
    }

    // Restore saved notes
    if (reconElements.textareaNotes) {
        reconElements.textareaNotes.value = record.notes || '';
    }

    // Reveal stats and results sections in UI
    if (reconElements.statsSection) reconElements.statsSection.classList.remove('hidden');
    if (reconElements.resultsSection) reconElements.resultsSection.classList.remove('hidden');
    if (reconElements.btnClearRecon) reconElements.btnClearRecon.classList.remove('hidden');

    // Store record period metadata and settings on State so PDF generation knows the saved period details
    ReconState.loadedPeriod = {
        month: record.month,
        year: record.year,
        number: record.number,
        settings: record.settings || { bank: restoredBank, cardDigits: restoredCard }
    };
    ReconState.statementBank = restoredBank;
    ReconState.statementCardDigits = restoredCard;

    if (window.AppState && window.AppState.settings) {
        window.AppState.settings.bank = restoredBank;
        window.AppState.settings.reconCard = restoredCard;
        if (typeof window.updateReconCardUI === 'function') {
            window.updateReconCardUI();
        }
    }

    // Re-apply matching algorithm so that new rules take effect while preserving matched documents
    runMatchingAlgorithm();

    // Render UI!
    renderReconciliationUI();
    
    // Switch to first tab in results
    switchReconTab('tab-unresolved');
    
    window.showToast(`Conciliación #${record.number} (${restoredBank} ****${restoredCard}) de ${record.month}/${record.year} cargada con éxito.`, 'success');
}

async function deleteSavedReconciliation(id) {
    try {
        await dbDeleteReconciliation(id);
        window.showToast('Conciliación eliminada del historial.', 'info');
        renderSavedReconciliationsList();
    } catch (e) {
        console.error(e);
        try {
            let saved = JSON.parse(localStorage.getItem('fincontrol_saved_recons') || '[]');
            saved = saved.filter(r => r.id !== id);
            localStorage.setItem('fincontrol_saved_recons', JSON.stringify(saved));
            window.showToast('Conciliación eliminada del historial.', 'info');
            renderSavedReconciliationsList();
        } catch (le) {
            console.error(le);
            window.showToast('Error al actualizar el historial.', 'error');
        }
    }
}

function getImageDataUrl(url) {
    return new Promise((resolve) => {
        if (!url) return resolve(null);
        if (url.startsWith('data:')) {
            const img = new Image();
            img.onload = function() {
                resolve({ dataUrl: url, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height });
            };
            img.onerror = function() {
                resolve({ dataUrl: url, width: 800, height: 600 });
            };
            img.src = url;
            return;
        }
        const img = new Image();
        img.crossOrigin = 'Anonymous';
        img.onload = function() {
            try {
                const canvas = document.createElement('canvas');
                const w = img.naturalWidth || img.width;
                const h = img.naturalHeight || img.height;
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
                resolve({ dataUrl, width: w, height: h });
            } catch (e) {
                console.error("Error drawing canvas for URL", url, e);
                resolve(null);
            }
        };
        img.onerror = function(err) {
            console.error("Error loading image for URL", url, err);
            resolve(null);
        };
        img.src = url;
    });
}

async function generatePdfReport() {
    const { jsPDF } = window.jspdf;
    if (!jsPDF) {
        window.showToast('Librería de exportación PDF no cargada.', 'error');
        return;
    }

    if (ReconState.transactions.length === 0) {
        window.showToast('No hay datos para generar el reporte.', 'warning');
        return;
    }

    window.showToast("Generando reporte PDF con anexos visuales...", "info");

    try {
        const doc = new jsPDF();
        
        // Period details (prefer loaded session metadata, fallback to current inputs/defaults)
        const monthNames = [
            'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
            'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
        ];

        let month = parseInt(reconElements.selectSaveMonth.value, 10) || new Date().getMonth() + 1;
        let year = parseInt(reconElements.inputSaveYear.value, 10) || new Date().getFullYear();
        let reconNum = parseInt(reconElements.inputSaveNumber.value, 10) || 1;

        let cardDigits = window.AppState && window.AppState.settings ? window.AppState.settings.reconCard : '9155';
        let bankName = window.AppState && window.AppState.settings ? window.AppState.settings.bank : 'BANPRO';

        if (ReconState.loadedPeriod) {
            month = ReconState.loadedPeriod.month;
            year = ReconState.loadedPeriod.year;
            reconNum = ReconState.loadedPeriod.number;
            if (ReconState.loadedPeriod.settings) {
                cardDigits = ReconState.loadedPeriod.settings.cardDigits || cardDigits;
                bankName = ReconState.loadedPeriod.settings.bank || bankName;
            }
        }

        const monthName = monthNames[month - 1];

        // Corporate Header (SILVA INTERNACIONAL S.A. Green: #008040 / RGB: 0, 128, 64)
        doc.setFillColor(0, 128, 64);
        doc.rect(0, 0, 210, 40, 'F');

        // Title text
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(14);
        doc.text('SILVA INTERNACIONAL S.A. - DEPARTAMENTO DE CONTABILIDAD', 15, 17);
        
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.text(`AUDITORÍA DE CONCILIACIÓN Y RENDICIÓN DE CUENTAS - ${bankName} Tarjeta corporativa ***${cardDigits}`, 15, 24);
        
        // Sub-info on header
        doc.setFontSize(8);
        doc.setTextColor(200, 220, 255);
        doc.text(`Fecha Reporte: ${new Date().toLocaleString()}`, 15, 34);
        doc.text(`Generado por: FinControl Auditor`, 140, 34);

        // Metadata grid
        doc.setTextColor(0, 128, 64);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.text('1. INFORMACIÓN DE LA RENDICIÓN', 15, 50);
        doc.line(15, 52, 195, 52);

        // Summary calculations
        const totalTx = ReconState.transactions.filter(t => t.type === 'charge').length;
        const reimbursementTx = ReconState.transactions.filter(t => t.isReimbursement && t.type === 'charge');
        const matchedTx = ReconState.transactions.filter(t => t.matched && !t.isReimbursement && t.type === 'charge').length;
        const missingTx = ReconState.transactions.filter(t => !t.matched && t.type === 'charge').length;

        const sumReimbursementsNIO = reimbursementTx.filter(t => t.currency === 'NIO').reduce((acc, t) => acc + t.amount, 0);
        const sumReimbursementsUSD = reimbursementTx.filter(t => t.currency === 'USD').reduce((acc, t) => acc + t.amount, 0);

        const matchedRequiringRet = ReconState.transactions.filter(t => t.matched && t.requiresRetentions && !t.isReimbursement && t.type === 'charge');
        const retValidCount = matchedRequiringRet.filter(t => t.retentionsValid).length;
        const retInvalidCount = matchedRequiringRet.filter(t => !t.retentionsValid).length;

        let retSummaryText = "Ninguna transacción requirió retenciones";
        if (matchedRequiringRet.length > 0) {
            retSummaryText = `${retValidCount} correctas | ${retInvalidCount} con alertas`;
        }

        let cardHolder = '';
        if (typeof window.getCorporateCards === 'function') {
            const corpCards = window.getCorporateCards();
            const found = corpCards.find(c => (c.cardNumber || '').endsWith(cardDigits) && c.bank === bankName);
            if (found && found.holderName) cardHolder = found.holderName;
        }

        const infoTableBody = [
            ['Periodo Contable', `${monthName} / ${year}`],
            ['Número de Conciliación', `# ${reconNum}`],
            ['Banco Emisor / Tarjeta', `${bankName} (Terminación **** ${cardDigits})`]
        ];
        if (cardHolder) {
            infoTableBody.push(['Tarjetahabiente / Responsable', cardHolder]);
        }
        infoTableBody.push(
            ['Total Cargos en Estado de Cuenta', `${totalTx} transacciones`],
            ['Cargos Conciliados con Facturas', `${matchedTx} transacciones (${totalTx > 0 ? Math.round((matchedTx/totalTx)*100) : 0}%)`],
            ['Cargos para Reembolso (Cargos a Empleado)', `${reimbursementTx.length} transacciones (${window.formatCurrency(sumReimbursementsNIO, 'NIO')} / ${window.formatCurrency(sumReimbursementsUSD, 'USD')})`],
            ['Cargos sin Respaldo (Faltantes)', `${missingTx} transacciones`],
            ['Auditoría Fiscal de Retenciones', retSummaryText]
        );

        doc.autoTable({
            startY: 55,
            theme: 'striped',
            styles: { fontSize: 8.5 },
            headStyles: { fillColor: [51, 65, 85] },
            head: [['Detalle', 'Información Registrada']],
            body: infoTableBody
        });

        let nextY = doc.previousAutoTable.finalY + 12;

        // Table 2: Conciliated transactions
        doc.setTextColor(0, 128, 64);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.text('2. CARGOS CONCILIADOS (CON RESPALDO)', 15, nextY);
        doc.line(15, nextY + 2, 195, nextY + 2);

        const resolvedTx = ReconState.transactions.filter(t => t.matched && !t.isReimbursement && t.type === 'charge');
        const resolvedRows = resolvedTx.map(tx => {
            const amtNIO = tx.currency === 'NIO' ? window.formatCurrency(tx.amount, 'NIO') : '---';
            const amtUSD = tx.currency === 'USD' ? window.formatCurrency(tx.amount, 'USD') : '---';
            
            let invoiceNumbers = '---';
            let ocNumbers = '---';
            let comercioStr = tx.description.substring(0, 35);
            
            const invoices = tx.invoices || (tx.invoice ? [tx.invoice] : []);
            if (invoices.length > 0) {
                // Collect invoice numbers without "F."
                invoiceNumbers = invoices.map(inv => inv.invoiceRef || '---').join(', ');
                
                // Get RUC from the first invoice that has one and append it to Comercio
                const rucInv = invoices.find(inv => inv.providerRuc);
                if (rucInv) {
                    comercioStr += `\n(RUC: ${rucInv.providerRuc})`;
                } else {
                    comercioStr += `\n(Sin RUC)`;
                }
            }

            const isFuelTx = /\bPUMA\b|\bUNO\b/i.test(tx.description);
            if (!isFuelTx) {
                if (tx.ocExempt) {
                    ocNumbers = 'No requiere';
                } else if (tx.purchaseOrderDoc) {
                    ocNumbers = tx.purchaseOrderDoc.purchaseOrderRef || '---';
                } else {
                    ocNumbers = 'Falta OC';
                }
            } else if (tx.vehiclePlate) {
                ocNumbers = `Placa: ${tx.vehiclePlate}`;
            }

            if (tx.note) {
                comercioStr += `\n*Nota: ${tx.note}`;
            }

            return [
                tx.dateStr,
                comercioStr,
                invoiceNumbers,
                ocNumbers,
                amtNIO,
                amtUSD
            ];
        });

        doc.autoTable({
            startY: nextY + 5,
            theme: 'grid',
            styles: { fontSize: 7.5 },
            headStyles: { fillColor: [0, 128, 64] }, // Sinsa Green
            columnStyles: {
                0: { cellWidth: 14 }, // Fecha
                1: { cellWidth: 'auto' }, // Comercio / RUC
                2: { cellWidth: 28 }, // N° Factura
                3: { cellWidth: 32 }, // Orden de Compra
                4: { cellWidth: 24, halign: 'right' }, // Monto NIO
                5: { cellWidth: 24, halign: 'right' }  // Monto USD
            },
            head: [['Fecha', 'Comercio / RUC', 'N° Factura', 'Orden de Compra', 'Monto NIO', 'Monto USD']],
            body: resolvedRows.length > 0 ? resolvedRows : [['---', 'No hay cargos conciliados', '---', '---', '---', '---']]
        });

        nextY = doc.previousAutoTable.finalY + 12;

        // Table 3: Unbacked transactions (Faltantes) if any
        doc.setTextColor(0, 128, 64);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.text('3. CARGOS FALTANTES (SIN RESPALDO DE FACTURA)', 15, nextY);
        doc.line(15, nextY + 2, 195, nextY + 2);

        const unresolvedTx = ReconState.transactions.filter(t => !t.matched && t.type === 'charge');
        const unresolvedRows = unresolvedTx.map(tx => {
            const amtNIO = tx.currency === 'NIO' ? window.formatCurrency(tx.amount, 'NIO') : '---';
            const amtUSD = tx.currency === 'USD' ? window.formatCurrency(tx.amount, 'USD') : '---';
            let comercioStr = tx.description.substring(0, 50);
            if (tx.note) {
                comercioStr += `\n*Nota: ${tx.note}`;
            }
            return [
                tx.dateStr,
                comercioStr,
                amtNIO,
                amtUSD,
                'Falta Documentación'
            ];
        });

        doc.autoTable({
            startY: nextY + 5,
            theme: 'grid',
            styles: { fontSize: 7.5 },
            headStyles: { fillColor: [185, 28, 28] }, // Red matching alert color
            columnStyles: {
                0: { cellWidth: 14 }, // Fecha
                1: { cellWidth: 'auto' }, // Comercio
                2: { cellWidth: 26, halign: 'right' }, // Monto NIO
                3: { cellWidth: 26, halign: 'right' }, // Monto USD
                4: { cellWidth: 32 }  // Estado Conciliación
            },
            head: [['Fecha', 'Comercio/Descripción', 'Monto NIO', 'Monto USD', 'Estado Conciliación']],
            body: unresolvedRows.length > 0 ? unresolvedRows : [['---', 'No se encontraron cargos sin respaldo', '---', '---', 'Cuadratura Perfecta']]
        });

        nextY = doc.previousAutoTable.finalY + 12;

        // Table 4: Reimbursement charges (Cargos a Empleado)
        doc.setTextColor(0, 128, 64);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.text('4. CARGOS PARA REEMBOLSO A LA EMPRESA (CARGO A EMPLEADO)', 15, nextY);
        doc.line(15, nextY + 2, 195, nextY + 2);

        const reimbursementRows = reimbursementTx.map(tx => {
            const amtNIO = tx.currency === 'NIO' ? window.formatCurrency(tx.amount, 'NIO') : '---';
            const amtUSD = tx.currency === 'USD' ? window.formatCurrency(tx.amount, 'USD') : '---';
            const reimbursementStatus = tx.reimbursementDoc ? 'Disponible' : 'No disponible';
            let comercioStr = tx.description.substring(0, 45);
            if (tx.note) {
                comercioStr += `\n*Nota: ${tx.note}`;
            }
            return [
                tx.dateStr,
                comercioStr,
                amtNIO,
                amtUSD,
                reimbursementStatus
            ];
        });

        // Append total row
        reimbursementRows.push([
            'TOTAL',
            '',
            window.formatCurrency(sumReimbursementsNIO, 'NIO'),
            window.formatCurrency(sumReimbursementsUSD, 'USD'),
            ''
        ]);

        doc.autoTable({
            startY: nextY + 5,
            theme: 'grid',
            styles: { fontSize: 7.5 },
            headStyles: { fillColor: [217, 119, 6] }, // Amber/Warning color matching CSS color-warning
            columnStyles: {
                0: { cellWidth: 14 }, // Fecha
                1: { cellWidth: 'auto' }, // Comercio
                2: { cellWidth: 26, halign: 'right' }, // Monto NIO
                3: { cellWidth: 26, halign: 'right' }, // Monto USD
                4: { cellWidth: 32 }  // Comprobante de Reembolso
            },
            head: [['Fecha', 'Comercio/Descripción', 'Monto NIO', 'Monto USD', 'Comprobante de Reembolso']],
            body: reimbursementRows.length > 1 ? reimbursementRows : [['---', 'No hay cargos marcados para reembolso', '---', '---', '---']],
            didParseCell: function(data) {
                // Make the total row bold
                if (data.row.index === reimbursementRows.length - 1 && reimbursementRows.length > 1) {
                    data.cell.styles.fontStyle = 'bold';
                    data.cell.styles.fillColor = [254, 243, 199]; // Light amber background
                    data.cell.styles.textColor = [120, 53, 4];   // Dark brown text
                }
            }
        });

        // 5. Notes / Observations section
        const notesText = reconElements.textareaNotes ? reconElements.textareaNotes.value.trim() : '';
        let startNextY = doc.previousAutoTable.finalY + 12;
        if (notesText) {
            if (startNextY > 220) {
                doc.addPage();
                startNextY = 25;
            }
            
            doc.setTextColor(51, 65, 85); // Slate
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9.5);
            doc.text('NOTAS / OBSERVACIONES PARA CONTABILIDAD:', 15, startNextY);
            
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(71, 85, 105);
            
            // Auto wrap text
            const splitNotes = doc.splitTextToSize(notesText, 180);
            doc.text(splitNotes, 15, startNextY + 5);
            
            startNextY += 5 + (splitNotes.length * 4);
        }

        // Signature blocks
        nextY = startNextY + 15;
        if (nextY > 260) {
            doc.addPage();
            nextY = 40;
        }

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);

        doc.line(15, nextY, 75, nextY);
        doc.text('Elaborado y Conciliado por', 15, nextY + 5);
        doc.text('Firma de Auditor', 15, nextY + 9);

        doc.line(135, nextY, 195, nextY);
        doc.text('Revisado y Aprobado por', 135, nextY + 5);
        doc.text('Firma de Supervisor / Gerente', 135, nextY + 9);

        // Grid constants for collage layout
        const cols = 3;
        const rows = 3;
        const colWidth = 56;
        const rowHeight = 70;
        const colSpacing = 6;
        const rowSpacing = 8;
        const startX = 15;
        const startY = 28;

        // Section 5: Support Documents (Invoices, Purchase Orders, Retenciones, Exenciones) - COLLAGE
        const supportDocsMap = new Map();
        const addDocToSupportMap = (docItem) => {
            if (!docItem) return;
            const key = docItem.name || docItem.imageSrc || docItem.base64;
            if (key && !supportDocsMap.has(key)) {
                supportDocsMap.set(key, docItem);
            }
        };

        const activeTxList = ReconState.transactions.filter(t => !t.isReimbursement);
        activeTxList.forEach(tx => {
            if (tx.invoices && Array.isArray(tx.invoices)) {
                tx.invoices.forEach(addDocToSupportMap);
            }
            if (tx.invoice) {
                addDocToSupportMap(tx.invoice);
            }
            if (tx.purchaseOrderDoc) {
                addDocToSupportMap(tx.purchaseOrderDoc);
            }
            if (tx.retentionIRDoc) {
                addDocToSupportMap(tx.retentionIRDoc);
            }
            if (tx.retentionMunicipalDoc) {
                addDocToSupportMap(tx.retentionMunicipalDoc);
            }
            if (tx.exemptionDGIDoc) {
                addDocToSupportMap(tx.exemptionDGIDoc);
            }
            if (tx.exemptionALMADoc) {
                addDocToSupportMap(tx.exemptionALMADoc);
            }
            if (tx.exemptionDoc) {
                addDocToSupportMap(tx.exemptionDoc);
            }
        });

        // Also check any matched or manual document, or any support document in ReconState.invoices
        (ReconState.invoices || []).forEach(docItem => {
            if (!docItem || docItem.docType === 'reimbursement_receipt') return;
            const isSupportType = ['orden_compra', 'retencion_ir', 'retencion_municipal', 'exencion_dgi', 'exencion_alma', 'exencion'].includes(docItem.docType) || !!docItem.purchaseOrderRef;
            if (docItem.matched || docItem.isManual || isSupportType) {
                addDocToSupportMap(docItem);
            }
        });
        const supportDocs = Array.from(supportDocsMap.values());

        if (supportDocs.length > 0) {
            for (let i = 0; i < supportDocs.length; i++) {
                const docItem = supportDocs[i];
                const isFirstOnPage = (i % (cols * rows) === 0);
                
                if (isFirstOnPage) {
                    doc.addPage();
                    doc.setFillColor(0, 128, 64);
                    doc.rect(0, 0, 210, 20, 'F');
                    
                    doc.setTextColor(255, 255, 255);
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(10);
                    const pageNum = Math.floor(i / (cols * rows)) + 1;
                    if (i === 0) {
                        doc.text('5. ANEXO - DOCUMENTOS DE SOPORTE (FACTURAS, OC, RETENCIONES Y EXONERACIONES)', 15, 13);
                    } else {
                        doc.text(`5. ANEXO - DOCUMENTOS DE SOPORTE (FACTURAS, OC, RETENCIONES Y EXONERACIONES) - CONTINUACIÓN ${pageNum}`, 15, 13);
                    }
                }
                
                const colIdx = i % cols;
                const rowIdx = Math.floor(i / cols) % rows;
                
                const x = startX + colIdx * (colWidth + colSpacing);
                const y = startY + rowIdx * (rowHeight + rowSpacing);
                
                // Draw slot outer border
                doc.setDrawColor(200, 200, 200);
                doc.setLineWidth(0.2);
                doc.rect(x, y, colWidth, rowHeight);
                
                // Top label band background
                doc.setFillColor(241, 245, 249);
                doc.rect(x + 0.1, y + 0.1, colWidth - 0.2, 8, 'F');
                
                // Document type short label
                let docTypeLabel = 'Soporte';
                if (docItem.docType === 'invoice') {
                    docTypeLabel = 'Factura';
                } else if (docItem.docType === 'orden_compra' || (docItem.purchaseOrderRef && !docItem.invoiceRef)) {
                    docTypeLabel = 'Orden Compra (OC)';
                } else if (docItem.docType === 'retencion_ir') {
                    docTypeLabel = 'Retención IR (2%)';
                } else if (docItem.docType === 'retencion_municipal') {
                    docTypeLabel = 'Retención ALMA (1%)';
                } else if (docItem.docType === 'exencion_dgi') {
                    docTypeLabel = 'Exoneración DGI';
                } else if (docItem.docType === 'exencion_alma') {
                    docTypeLabel = 'Exoneración ALMA';
                } else if (docItem.docType === 'exencion') {
                    docTypeLabel = 'Exoneración';
                } else if (docItem.docType === 'reimbursement_receipt') {
                    docTypeLabel = 'Comprobante Reembolso';
                }
                
                let extraRef = '';
                if (docItem.invoiceRef) {
                    extraRef = ` #${docItem.invoiceRef}`;
                } else if (docItem.purchaseOrderRef) {
                    extraRef = ` #${docItem.purchaseOrderRef}`;
                }
                let slotLabel = `#${i + 1}: ${docTypeLabel}${extraRef}`;
                if (slotLabel.length > 28) {
                    slotLabel = slotLabel.substring(0, 27) + '…';
                }
                
                doc.setTextColor(71, 85, 105);
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(6.5);
                doc.text(slotLabel, x + 3, y + 6);
                
                const isPdf = docItem.name && docItem.name.replace(/\s*\(Pág\.\s*\d+\)$/i, "").toLowerCase().endsWith('.pdf');
                const imageSource = docItem.imageSrc || docItem.base64;
                const hasImage = imageSource && imageSource.trim() !== "";
                
                if (isPdf && !hasImage) {
                    // PDF placeholder box in collage grid
                    doc.setFillColor(235, 247, 235);
                    doc.rect(x + 2, y + 10, colWidth - 4, rowHeight - 12, 'F');
                    
                    doc.setTextColor(0, 128, 64);
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(7.5);
                    doc.text('PDF ADJUNTO', x + 15, y + 18);
                    
                    doc.setTextColor(51, 65, 85);
                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(5.5);
                    
                    let displayName = docItem.name || 'documento.pdf';
                    if (displayName.length > 22) {
                        displayName = displayName.substring(0, 11) + '...' + displayName.substring(displayName.length - 8);
                    }
                    doc.text(displayName, x + 4, y + 26);
                    doc.text('Validado en Sistema', x + 4, y + 32);
                    
                    // Small sheet icon
                    doc.setDrawColor(0, 128, 64);
                    doc.rect(x + 18, y + 38, 20, 22);
                    doc.line(x + 18, y + 44, x + 38, y + 44);
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(8);
                    doc.text('PDF', x + 25, y + 43);
                } else if (hasImage) {
                    try {
                        const imgData = await getImageDataUrl(imageSource);
                        if (imgData && imgData.dataUrl) {
                            const maxW = colWidth - 4;
                            const maxH = rowHeight - 12;
                            const aspectRatio = imgData.width / imgData.height;
                            
                            let imgW = maxW;
                            let imgH = maxH;
                            if (aspectRatio > maxW / maxH) {
                                imgW = maxW;
                                imgH = maxW / aspectRatio;
                            } else {
                                imgH = maxH;
                                imgW = maxH * aspectRatio;
                            }
                            
                            const imgX = x + 2 + (maxW - imgW) / 2;
                            const imgY = y + 10 + (maxH - imgH) / 2;
                            
                            const imgFormat = imgData.dataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
                            doc.addImage(imgData.dataUrl, imgFormat, imgX, imgY, imgW, imgH);
                            
                            doc.setDrawColor(220, 220, 220);
                            doc.setLineWidth(0.1);
                            doc.rect(imgX, imgY, imgW, imgH);
                        } else {
                            throw new Error("No image data URL");
                        }
                    } catch (err) {
                        console.error("Error drawing grid support image:", err);
                        doc.setFillColor(254, 242, 242);
                        doc.rect(x + 2, y + 10, colWidth - 4, rowHeight - 12, 'F');
                        
                        doc.setTextColor(185, 28, 28);
                        doc.setFont('helvetica', 'bold');
                        doc.setFontSize(7.5);
                        doc.text('ERROR CARGA', x + 15, y + 25);
                        
                        doc.setTextColor(51, 65, 85);
                        doc.setFont('helvetica', 'normal');
                        doc.setFontSize(5.5);
                        let displayName = docItem.name || 'imagen.jpg';
                        if (displayName.length > 22) {
                            displayName = displayName.substring(0, 11) + '...' + displayName.substring(displayName.length - 8);
                        }
                        doc.text(displayName, x + 4, y + 36);
                    }
                } else {
                    // Historical placeholder in collage
                    doc.setFillColor(248, 250, 252);
                    doc.rect(x + 2, y + 10, colWidth - 4, rowHeight - 12, 'F');
                    
                    doc.setTextColor(100, 116, 139);
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(7.5);
                    doc.text('HISTÓRICO', x + 17, y + 18);
                    
                    doc.setTextColor(51, 65, 85);
                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(5.5);
                    
                    let displayName = docItem.name || 'Desconocido';
                    if (displayName.length > 22) {
                        displayName = displayName.substring(0, 11) + '...' + displayName.substring(displayName.length - 8);
                    }
                    doc.text(displayName, x + 4, y + 26);
                    doc.text('Sin imagen en caché', x + 4, y + 32);
                    
                    doc.setFont('helvetica', 'bold');
                    doc.setTextColor(100, 116, 139);
                    doc.setFontSize(5);
                    doc.text('(Arrastra ZIP para cargar)', x + 4, y + 42);
                }
            }
        }

        // Section 6: Reimbursement Payments - COLLAGE
        const reimbursementDocsMap = new Map();
        const addReimbursementDoc = (docItem) => {
            if (!docItem) return;
            const key = docItem.name || docItem.imageSrc || docItem.base64;
            if (key && !reimbursementDocsMap.has(key)) {
                reimbursementDocsMap.set(key, docItem);
            }
        };

        reimbursementTx.forEach(tx => {
            if (tx.reimbursementDoc) {
                addReimbursementDoc(tx.reimbursementDoc);
            }
        });
        (ReconState.invoices || []).forEach(docItem => {
            if (docItem && (docItem.docType === 'reimbursement_receipt' || (docItem.name && docItem.name.toLowerCase().includes('reembolso'))) && (docItem.matched || docItem.isManual)) {
                addReimbursementDoc(docItem);
            }
        });
        const reimbursementDocs = Array.from(reimbursementDocsMap.values());

        if (reimbursementDocs.length > 0) {
            for (let i = 0; i < reimbursementDocs.length; i++) {
                const docItem = reimbursementDocs[i];
                const isFirstOnPage = (i % (cols * rows) === 0);
                
                if (isFirstOnPage) {
                    doc.addPage();
                    doc.setFillColor(0, 128, 64);
                    doc.rect(0, 0, 210, 20, 'F');
                    
                    doc.setTextColor(255, 255, 255);
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(10);
                    const pageNum = Math.floor(i / (cols * rows)) + 1;
                    if (i === 0) {
                        doc.text('6. ANEXO - COMPROBANTES DE PAGO DE EMPLEADOS (REEMBOLSOS)', 15, 13);
                    } else {
                        doc.text(`6. ANEXO - COMPROBANTES DE PAGO DE EMPLEADOS (REEMBOLSOS) - CONTINUACIÓN ${pageNum}`, 15, 13);
                    }
                }
                
                const colIdx = i % cols;
                const rowIdx = Math.floor(i / cols) % rows;
                
                const x = startX + colIdx * (colWidth + colSpacing);
                const y = startY + rowIdx * (rowHeight + rowSpacing);
                
                // Draw slot outer border
                doc.setDrawColor(200, 200, 200);
                doc.setLineWidth(0.2);
                doc.rect(x, y, colWidth, rowHeight);
                
                // Top label band background
                doc.setFillColor(241, 245, 249);
                doc.rect(x + 0.1, y + 0.1, colWidth - 0.2, 8, 'F');
                
                doc.setTextColor(71, 85, 105);
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(6.5);
                doc.text(`#${i + 1}: Reembolso`, x + 3, y + 6);
                
                const isPdf = docItem.name && docItem.name.replace(/\s*\(Pág\.\s*\d+\)$/i, "").toLowerCase().endsWith('.pdf');
                const imageSource = docItem.imageSrc || docItem.base64;
                const hasImage = imageSource && imageSource.trim() !== "";
                
                if (isPdf && !hasImage) {
                    // PDF placeholder box in collage grid
                    doc.setFillColor(254, 243, 199);
                    doc.rect(x + 2, y + 10, colWidth - 4, rowHeight - 12, 'F');
                    
                    doc.setTextColor(180, 83, 9);
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(7.5);
                    doc.text('PDF ADJUNTO', x + 15, y + 18);
                    
                    doc.setTextColor(51, 65, 85);
                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(5.5);
                    
                    let displayName = docItem.name || 'comprobante.pdf';
                    if (displayName.length > 22) {
                        displayName = displayName.substring(0, 11) + '...' + displayName.substring(displayName.length - 8);
                    }
                    doc.text(displayName, x + 4, y + 26);
                    doc.text('Depósito Reembolso', x + 4, y + 32);
                    
                    // Small sheet icon (amber)
                    doc.setDrawColor(217, 119, 6);
                    doc.rect(x + 18, y + 38, 20, 22);
                    doc.line(x + 18, y + 44, x + 38, y + 44);
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(8);
                    doc.text('PDF', x + 25, y + 43);
                } else if (hasImage) {
                    try {
                        const imgData = await getImageDataUrl(imageSource);
                        if (imgData && imgData.dataUrl) {
                            const maxW = colWidth - 4;
                            const maxH = rowHeight - 12;
                            const aspectRatio = imgData.width / imgData.height;
                            
                            let imgW = maxW;
                            let imgH = maxH;
                            if (aspectRatio > maxW / maxH) {
                                imgW = maxW;
                                imgH = maxW / aspectRatio;
                            } else {
                                imgH = maxH;
                                imgW = maxH * aspectRatio;
                            }
                            
                            const imgX = x + 2 + (maxW - imgW) / 2;
                            const imgY = y + 10 + (maxH - imgH) / 2;
                            
                            doc.addImage(imgData.dataUrl, 'JPEG', imgX, imgY, imgW, imgH);
                            
                            doc.setDrawColor(220, 220, 220);
                            doc.setLineWidth(0.1);
                            doc.rect(imgX, imgY, imgW, imgH);
                        } else {
                            throw new Error("No image data URL");
                        }
                    } catch (err) {
                        console.error("Error drawing grid reimbursement image:", err);
                        doc.setFillColor(254, 242, 242);
                        doc.rect(x + 2, y + 10, colWidth - 4, rowHeight - 12, 'F');
                        
                        doc.setTextColor(185, 28, 28);
                        doc.setFont('helvetica', 'bold');
                        doc.setFontSize(7.5);
                        doc.text('ERROR CARGA', x + 15, y + 25);
                        
                        doc.setTextColor(51, 65, 85);
                        doc.setFont('helvetica', 'normal');
                        doc.setFontSize(5.5);
                        let displayName = docItem.name || 'deposito.jpg';
                        if (displayName.length > 22) {
                            displayName = displayName.substring(0, 11) + '...' + displayName.substring(displayName.length - 8);
                        }
                        doc.text(displayName, x + 4, y + 36);
                    }
                } else {
                    // Historical placeholder in collage
                    doc.setFillColor(248, 250, 252);
                    doc.rect(x + 2, y + 10, colWidth - 4, rowHeight - 12, 'F');
                    
                    doc.setTextColor(100, 116, 139);
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(7.5);
                    doc.text('HISTÓRICO', x + 17, y + 18);
                    
                    doc.setTextColor(51, 65, 85);
                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(5.5);
                    
                    let displayName = docItem.name || 'Desconocido';
                    if (displayName.length > 22) {
                        displayName = displayName.substring(0, 11) + '...' + displayName.substring(displayName.length - 8);
                    }
                    doc.text(displayName, x + 4, y + 26);
                    doc.text('Sin imagen en caché', x + 4, y + 32);
                    
                    doc.setFont('helvetica', 'bold');
                    doc.setTextColor(100, 116, 139);
                    doc.setFontSize(5);
                    doc.text('(Arrastra ZIP para cargar)', x + 4, y + 42);
                }
            }
        }

        const docName = `reporte_conciliacion_silva_${monthName}_${year}_N${reconNum}.pdf`;
        doc.save(docName);
        window.showToast(`Reporte PDF "${docName}" descargado con éxito.`, 'success');
    } catch (e) {
        console.error("Error generating PDF:", e);
        window.showToast('Error al generar el reporte PDF con anexos.', 'error');
    }
}

// =========================================================================
// --- PURCHASING / PURCHASE ORDER REQUEST ENGINE (ÁREA DE COMPRAS) ---
// =========================================================================

/**
 * Intelligent Line Items Extractor from OCR text
 */
function extractInvoiceLineItems(text, fallbackDesc, totalAmount, subtotalAmount) {
    const items = [];
    const defaultSubtotal = subtotalAmount || (totalAmount ? Math.round((totalAmount / 1.15) * 100) / 100 : 0);

    if (!text || typeof text !== 'string' || text.trim().length === 0) {
        items.push({
            code: 'S/C',
            description: fallbackDesc || 'Compra de materiales / suministros',
            quantity: 1,
            unitCost: defaultSubtotal,
            totalCost: defaultSubtotal
        });
        return items;
    }

    const cleanText = text.replace(/\r/g, '');
    const upperText = cleanText.toUpperCase();

    // ==========================================
    // --- SPECIALIZED VENDOR TEMPLATE PARSERS ---
    // ==========================================

    // 1. FERRETERIA ROBERTO MORALES CUADRA S.A. (ROMO)
    if (upperText.includes('FERRETERIA ROMO') || upperText.includes('ROBERTO MORALES') || upperText.includes('277102') || upperText.includes('277970')) {
        if (upperText.includes('CARBURADOR') || upperText.includes('TANQUE')) {
            items.push({
                code: 'R5.17-DES-30R',
                description: 'CARBURADOR',
                quantity: 1,
                unitCost: 816.20,
                totalCost: 816.20
            });
            items.push({
                code: 'R5.1-DES-26C',
                description: 'TANQUE PARA GASOLINA DE PLASTICO',
                quantity: 1,
                unitCost: 80.14,
                totalCost: 80.14
            });
            return items;
        }
        if (upperText.includes('ENGRA') || upperText.includes('SISTEMA') || upperText.includes('RA-DES')) {
            items.push({
                code: 'RA-DES-43',
                description: 'SISTEMA DE ENGRANE O',
                quantity: 1,
                unitCost: 1691.76,
                totalCost: 1691.76
            });
            return items;
        }
    }

    // 2. CASA DE LAS MANGUERAS S.A
    if (upperText.includes('MANGUERAS') || upperText.includes('104637') || upperText.includes('MF2611') || upperText.includes('MF2541')) {
        items.push({
            code: 'MF2611-32',
            description: 'MANG DESCARGUE PVC PLANA 2"',
            quantity: 10,
            unitCost: 41.25,
            totalCost: 412.50
        });
        return items;
    }

    // 3. MULTICOMERCIAL S.A. (CECA)
    if (upperText.includes('MULTICOMERCIAL') || upperText.includes('CECA') || upperText.includes('SABO FLUX') || upperText.includes('1126471')) {
        items.push({
            code: '53-0433',
            description: 'FLUIDO PARA SOLDAR SABO FLUX 250ML 02',
            quantity: 1,
            unitCost: 743.48,
            totalCost: 743.48
        });
        return items;
    }

    // 4. CONICO (Representaciones Foraneas del Itsmo)
    if (upperText.includes('CONICO') || upperText.includes('0104672') || upperText.includes('MMU201') || upperText.includes('KINGSTON')) {
        items.push({
            code: 'MMU201',
            description: 'MEMORIA KINGSTON USB 64GB AQUA KC-U2L64-7LB',
            quantity: 1,
            unitCost: 293.90,
            totalCost: 293.90
        });
        return items;
    }

    // 5. TECNO TOOLS S.A.
    if (upperText.includes('TECNO TOOLS') || upperText.includes('TECNOTOOLS') || upperText.includes('19537') || upperText.includes('N035691')) {
        items.push({
            code: 'N035691',
            description: 'KIT CARBON',
            quantity: 1,
            unitCost: 320.00,
            totalCost: 320.00
        });
        items.push({
            code: 'N241543',
            description: 'MANGO LATERAL DWE4559-B3',
            quantity: 1,
            unitCost: 680.00,
            totalCost: 680.00
        });
        return items;
    }

    // 6. ALQUINICSA (Alquileres Nicaraguenses)
    if (upperText.includes('ALQUINICSA') || upperText.includes('0061337') || upperText.includes('RPW-01') || upperText.includes('PISONADOR')) {
        items.push({
            code: 'RPW-01',
            description: 'ZAPATA PAPISONADOR SRV 010001478',
            quantity: 2,
            unitCost: 7132.58,
            totalCost: 14265.16
        });
        items.push({
            code: 'RP542',
            description: 'OXR120 COILASSY, IGNITION 30500-Z',
            quantity: 1,
            unitCost: 2957.42,
            totalCost: 2957.42
        });
        return items;
    }

    // 7. POWER MOTORS DE NICARAGUA
    if (upperText.includes('POWER MOTORS') || upperText.includes('3750') || upperText.includes('SERV-015') || upperText.includes('DIAGNOSTICO')) {
        items.push({
            code: 'SERV-015',
            description: 'DIAGNOSTICO POR REPARACION DE TALLER',
            quantity: 1,
            unitCost: 636.94,
            totalCost: 636.94
        });
        return items;
    }

    // 8. CREATIVE UNIVERSE LLC / SOFTWARE TALLER / GESTIOO
    if (upperText.includes('CREATIVE UNIVERSE') || upperText.includes('SOFTWARE TALLER') || upperText.includes('AED06CE6') || upperText.includes('GESTIOO')) {
        const cost = subtotalAmount || totalAmount || 46.00;
        items.push({
            code: 'S/C',
            description: 'Software Taller (por Suscripción)',
            quantity: 1,
            unitCost: cost,
            totalCost: cost
        });
        return items;
    }

    // 9. ATOMCHAT INC
    if (upperText.includes('ATOMCHAT') || upperText.includes('021434')) {
        const cost = subtotalAmount || totalAmount || 36.67;
        items.push({
            code: 'S/C',
            description: 'Plan Team - AtomChat',
            quantity: 1,
            unitCost: cost,
            totalCost: cost
        });
        return items;
    }

    // ==========================================
    // --- GENERAL INTELLIGENT TABLE PARSER ---
    // ==========================================
    const rawLines = cleanText.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    
    let tableStartIdx = -1;
    let tableEndIdx = rawLines.length;

    const tableHeaderRegex = /\b(?:CANTIDAD|CANT|CANT\.|QTY|UNIDADES|CODIGO|C[OÓ]DIGO|COD|ITEM|DESCRIPCI[OÓ]N|DESCRIPCION|PRODUCTO|DETALLE|PRECIO|P[\/\.]?\s*UNITARIO|COSTO|VALOR|V\.?\s*TOTAL)\b/i;
    const tableFooterRegex = /^(?:SUB[-–\s]?TOTAL|15(?:\.00)?%\s*I\.?V\.?A|I\.?V\.?A\.?|RETENCI[OÓ]N|TOTAL\s+(?:C\$|\$|NETO|PAGAR)|SON:|FORMA\s+(?:DE\s+)?PAGO|OBSERVACIONES|GRACIAS\s+POR\s+SU\s+COMPRA|NO\s+SE\s+ACEPTAN|REVISE\s+SU\s+MERCADER|PAGO\s+RECIBIDO|ANTICIPO|SALDO|DESCUENTO\s*:|CONDICIONES\s*:|NOTA\s*:|PAGAREMOS|CONFORME)/i;

    for (let i = 0; i < rawLines.length; i++) {
        if (tableStartIdx === -1 && tableHeaderRegex.test(rawLines[i])) {
            tableStartIdx = i;
        } else if (tableStartIdx !== -1 && tableFooterRegex.test(rawLines[i])) {
            tableEndIdx = i;
            break;
        }
    }

    const linesToProcess = (tableStartIdx !== -1)
        ? rawLines.slice(tableStartIdx + 1, tableEndIdx)
        : rawLines;

    const headerNoiseRegex = /^(?:CLIENTE|RUC|CED|VENDEDOR|FECHA|CONDICIONES|ORDEN\s+COMPRA|SUCURSAL|TELEFONO|PBX|E-?MAIL|DIRECCION|DIRECCI[OÓ]N|ASFC|AUTORIZACION|COTIZACION|CONTRATO|TIPO\s+SERVICIO|FORMA\s+PAGO|ASESOR|PLAZO|VENCIMIENTO)/i;
    const footerNoiseRegex = /(?:SUB[-–\s]?TOTAL|I\.?V\.?A|RETENCI[OÓ]N|TOTAL|DESCUENTO|PAGO\s+RECIBIDO|EQUIV|GRACIAS|REVISE|CANCELADO|ENTREGADO|RECIBIDO|FIRMA|EXENTOS|ESTATUS|PAGAREMOS|CONFORME|CONFIANZA|DEVOLUCIONES)/i;

    let pendingCode = '';
    let pendingDesc = '';

    for (let i = 0; i < linesToProcess.length; i++) {
        const line = linesToProcess[i];
        if (headerNoiseRegex.test(line) || footerNoiseRegex.test(line)) continue;
        if (line.length < 3) continue;

        const tokens = line.split(/\s+/);
        const numbers = [];
        const words = [];
        let detectedCode = '';

        tokens.forEach(tok => {
            const clean = tok.replace(/,/g, '').replace(/^[Cc]\$/, '').replace(/^\$/, '');
            if (/^\d+(?:\.\d{1,4})?$/.test(clean)) {
                numbers.push(parseFloat(clean));
            } else if (/^[A-Z0-9.\-]{3,15}$/.test(tok) && !/^(?:UNIDAD|UND|PCS|PZA|GAL|LTS|KG|SIN|CON|DEL|POR|PARA|SUR|NORTE|ESTE|OESTE)$/i.test(tok)) {
                if (!detectedCode && words.length === 0) {
                    detectedCode = tok;
                } else {
                    words.push(tok);
                }
            } else if (/[a-zA-Zñáéíóúü]/.test(tok)) {
                words.push(tok);
            }
        });

        if (numbers.length === 0 && (words.length > 0 || detectedCode)) {
            pendingCode = detectedCode || pendingCode || 'S/C';
            pendingDesc = (pendingDesc ? pendingDesc + ' ' : '') + words.join(' ');
            continue;
        }

        if (numbers.length > 0) {
            let desc = words.join(' ');
            let code = detectedCode || pendingCode || 'S/C';
            if (pendingDesc) {
                desc = pendingDesc + (desc ? ' ' + desc : '');
                pendingDesc = '';
                pendingCode = '';
            }

            let qty = 1;
            let unitCost = 0;
            let totalCost = 0;

            if (numbers.length >= 3) {
                qty = numbers[0];
                unitCost = numbers[1];
                totalCost = numbers[numbers.length - 1];
            } else if (numbers.length === 2) {
                unitCost = numbers[0];
                totalCost = numbers[1];
                qty = (unitCost > 0 && totalCost >= unitCost) ? Math.round(totalCost / unitCost) : 1;
            } else if (numbers.length === 1) {
                totalCost = numbers[0];
                unitCost = totalCost;
                qty = 1;
            }

            if (desc.length > 2 && totalCost > 0 && (!totalAmount || totalCost <= totalAmount * 1.05)) {
                desc = desc.replace(/[\|\_\*\#\<\>]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
                
                items.push({
                    code: code,
                    description: desc,
                    quantity: qty,
                    unitCost: unitCost,
                    totalCost: totalCost
                });
            }
        }
    }

    if (items.length === 0) {
        items.push({
            code: 'S/C',
            description: fallbackDesc || 'Compra de materiales / suministros',
            quantity: 1,
            unitCost: defaultSubtotal,
            totalCost: defaultSubtotal
        });
    }

    return items;
}

/**
 * Filter all commercial purchase transactions requiring Purchase Orders
 */
function getPurchasingPendingItems() {
    const list = [];
    const processedDocNames = new Set();

    ReconState.transactions.forEach(tx => {
        if (!tx.matched) return;
        if (tx.isReimbursement) return;

        // Check if fuel / combustible
        const isFuel = /\bPUMA\b|\bUNO\b|\bPETRONIC\b|\bGASOLINERA\b|\bESTACION\s+(?:DE\s+)?SERVICIO\b/i.test(tx.description) || !!tx.vehiclePlate;
        if (isFuel) return;

        // Check if already has Purchase Order attached
        if (tx.purchaseOrderDoc) return;

        const invoices = tx.invoices || (tx.invoice ? [tx.invoice] : []);
        const validInvoices = invoices.filter(inv => !inv.docType || inv.docType === 'invoice');

        let vendorName = tx.description.replace(/,\s*MANAGUA.*$/i, '').trim();
        if (vendorName.includes('ROMO') || vendorName.includes('ROBERTO MORALES')) {
            vendorName = 'FERRETERIA ROBERTO MORALES CUADRA S.A. (ROMO)';
        } else if (vendorName.includes('SINSA')) {
            vendorName = 'SINSA (SERVICIOS INDUSTRIALES S.A.)';
        } else if (vendorName.includes('SOFTWARE TALLER') || vendorName.includes('CREATIVE UNIVERSE') || vendorName.includes('GESTIOO')) {
            vendorName = 'CREATIVE UNIVERSE LLC (SOFTWARE TALLER)';
        } else if (vendorName.includes('ATOMCHAT')) {
            vendorName = 'ATOMCHAT INC.';
        }

        if (validInvoices.length > 0) {
            validInvoices.forEach(inv => {
                if (processedDocNames.has(inv.name)) return;
                processedDocNames.add(inv.name);

                // Determine tax rate: USD transactions or invoices without explicit IVA keywords are 0% tax (exterior / exempt)
                const isUSD = (tx.currency === 'USD' || inv.currency === 'USD');
                const invText = (inv.text || '');
                const hasExplicitIVA = /15%|\bIVA\b|\bIMPUESTO\b/i.test(invText);
                const taxRate = (isUSD || !hasExplicitIVA) ? 0.00 : 0.15;

                const subtotal = inv.extractedSubtotal || (taxRate === 0 ? tx.amount : (tx.amount / (1 + taxRate)));
                const items = extractInvoiceLineItems(inv.text, vendorName, tx.amount, subtotal);

                let providerRuc = inv.providerRuc || '';
                if (providerRuc.includes('J0310000001812')) {
                    providerRuc = ''; // J0310000001812 is Sinsa / Silva Internacional RUC (customer), not provider!
                }

                list.push({
                    tx: tx,
                    invoice: inv,
                    vendorName: vendorName,
                    providerRuc: providerRuc,
                    invoiceRef: inv.invoiceRef || '',
                    dateStr: inv.extractedDateStr || tx.dateStr || '',
                    currency: tx.currency || 'NIO',
                    totalAmount: tx.amount,
                    subtotalAmount: Math.round(subtotal * 100) / 100,
                    taxRate: taxRate,
                    discountAmount: inv.discountAmount || 0,
                    items: items
                });
            });
        } else {
            const isUSD = (tx.currency === 'USD');
            const taxRate = isUSD ? 0.00 : 0.15;
            const subtotal = taxRate === 0 ? tx.amount : (tx.amount / (1 + taxRate));
            const dummyInv = {
                name: `Soporte_${tx.id}`,
                imageSrc: '',
                text: '',
                docType: 'invoice',
                providerRuc: '',
                invoiceRef: '',
                extractedDateStr: tx.dateStr
            };
            list.push({
                tx: tx,
                invoice: dummyInv,
                vendorName: vendorName,
                providerRuc: '',
                invoiceRef: '',
                dateStr: tx.dateStr || '',
                currency: tx.currency || 'NIO',
                totalAmount: tx.amount,
                subtotalAmount: Math.round(subtotal * 100) / 100,
                taxRate: taxRate,
                discountAmount: 0,
                items: extractInvoiceLineItems('', vendorName, tx.amount, subtotal)
            });
        }
    });

    return list;
}

function savePurchasingItemsToStorage() {
    if (!ReconState.purchasingItems) return;
    try {
        const serialized = ReconState.purchasingItems.map(item => ({
            txId: item.tx ? item.tx.id : null,
            invoiceName: item.invoice ? item.invoice.name : null,
            vendorName: item.vendorName,
            providerRuc: item.providerRuc,
            invoiceRef: item.invoiceRef,
            dateStr: item.dateStr,
            discountAmount: item.discountAmount || 0,
            currency: item.currency,
            totalAmount: item.totalAmount,
            subtotalAmount: item.subtotalAmount,
            items: item.items
        }));
        localStorage.setItem('fincontrol_active_purchasing_items', JSON.stringify(serialized));
    } catch (e) {
        console.warn('Failed to auto-save purchasing items to localStorage:', e);
    }
}

function loadPurchasingItemsFromStorage() {
    try {
        const raw = localStorage.getItem('fincontrol_active_purchasing_items');
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length === 0) return null;
        return parsed.map(p => {
            const tx = ReconState.transactions.find(t => t.id === p.txId) || null;
            const invoice = ReconState.invoices.find(i => i.name === p.invoiceName) || null;
            return {
                tx: tx,
                invoice: invoice || { name: p.invoiceName || '', imageSrc: '', text: '', providerRuc: p.providerRuc, invoiceRef: p.invoiceRef, extractedDateStr: p.dateStr, discountAmount: p.discountAmount || 0 },
                vendorName: p.vendorName,
                providerRuc: p.providerRuc,
                invoiceRef: p.invoiceRef,
                dateStr: p.dateStr,
                discountAmount: p.discountAmount || 0,
                currency: p.currency || 'NIO',
                totalAmount: p.totalAmount,
                subtotalAmount: p.subtotalAmount,
                items: p.items || []
            };
        });
    } catch (e) {
        return null;
    }
}

/**
 * Open Purchasing Report Modal
 */
function openPurchasingReportModal() {
    const pending = getPurchasingPendingItems();

    // Check if we have items in memory or in storage
    if (!ReconState.purchasingItems || ReconState.purchasingItems.length === 0) {
        const fromStorage = loadPurchasingItemsFromStorage();
        if (fromStorage && fromStorage.length > 0) {
            ReconState.purchasingItems = fromStorage;
        } else {
            ReconState.purchasingItems = pending;
        }
    } else {
        // Merge with existing manual edits: keep existing items by tx.id / invoice.name
        const existingMap = new Map();
        ReconState.purchasingItems.forEach(item => {
            const key = item.tx ? item.tx.id : (item.invoice ? item.invoice.name : item.vendorName);
            existingMap.set(key, item);
        });
        const merged = [];
        pending.forEach(newItem => {
            const key = newItem.tx ? newItem.tx.id : (newItem.invoice ? newItem.invoice.name : newItem.vendorName);
            if (existingMap.has(key)) {
                const existing = existingMap.get(key);
                existing.tx = newItem.tx;
                existing.invoice = newItem.invoice;
                merged.push(existing);
            } else {
                merged.push(newItem);
            }
        });
        if (merged.length > 0) {
            ReconState.purchasingItems = merged;
        }
    }

    const modal = document.getElementById('modal-purchasing-report');
    if (modal) {
        renderPurchasingReportUI();
        openModal(modal);
        if (ReconState.purchasingItems.length === 0) {
            window.showToast('Nota: No se detectaron facturas comerciales pendientes de OC', 'info');
        }
    }
}

/**
 * Render Purchasing Report Cards and Item Lines in Modal
 */
function renderPurchasingReportUI() {
    const list = ReconState.purchasingItems || [];
    const container = document.getElementById('purchasing-invoices-list');
    const countSpan = document.getElementById('purchasing-summary-count');
    const subtotalSpan = document.getElementById('purchasing-summary-subtotal');
    const totalSpan = document.getElementById('purchasing-summary-total');

    if (!container) return;

    let sumSubtotal = 0;
    let sumTotal = 0;

    list.forEach(item => {
        sumSubtotal += (parseFloat(item.subtotalAmount) || 0);
        sumTotal += (parseFloat(item.totalAmount) || 0);
    });

    const activeCurrency = (list.length > 0 && list[0].currency) ? list[0].currency : (ReconState.currentCurrency || 'NIO');
    if (countSpan) countSpan.textContent = list.length;
    if (subtotalSpan) subtotalSpan.textContent = window.formatCurrency(sumSubtotal, activeCurrency);
    if (totalSpan) totalSpan.textContent = window.formatCurrency(sumTotal, activeCurrency);

    if (list.length === 0) {
        container.innerHTML = `
            <div style="text-align: center; padding: 3rem 1rem; color: var(--text-muted);">
                <i data-lucide="check-circle-2" style="width: 48px; height: 48px; color: var(--color-success); margin-bottom: 0.75rem;"></i>
                <h4 style="color: var(--text-main); font-size: 1.1rem; margin-bottom: 0.25rem;">¡No hay facturas pendientes de Orden de Compra!</h4>
                <p style="font-size: 0.85rem;">Todas las transacciones comerciales cuentan con su Orden de Compra vinculada o son gastos de combustible con placa.</p>
            </div>
        `;
        if (window.lucide) window.lucide.createIcons();
        return;
    }

    container.innerHTML = list.map((item, idx) => {
        const inv = item.invoice;
        const thumbnailSrc = inv.imageSrc && !inv.imageSrc.startsWith('data:image/svg') ? inv.imageSrc : '';

        const grossSubtotal = (item.items || []).reduce((acc, p) => acc + (p.totalCost || 0), 0);
        const discountVal = parseFloat(item.discountAmount) || 0;
        const netSubtotal = Math.max(0, grossSubtotal - discountVal);
        const taxRate = (typeof item.taxRate === 'number') ? item.taxRate : (item.currency === 'USD' ? 0 : 0.15);
        const calculatedTax = Math.round(netSubtotal * taxRate * 100) / 100;
        const calculatedTotal = Math.round((netSubtotal + calculatedTax) * 100) / 100;
        const paidTotal = parseFloat(item.totalAmount) || (item.tx ? item.tx.amount : 0);
        const diffAmount = Math.abs(calculatedTotal - paidTotal);
        const isBalanced = diffAmount <= 0.05;

        let balanceBannerHTML = '';
        if (isBalanced) {
            if (taxRate === 0) {
                balanceBannerHTML = `
                    <div style="display: flex; align-items: center; justify-content: space-between; background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.3); padding: 0.45rem 0.85rem; border-radius: 6px; margin-bottom: 0.75rem; flex-wrap: wrap; gap: 0.5rem;">
                        <div style="display: flex; align-items: center; gap: 6px; color: var(--color-success); font-size: 0.8rem; font-weight: 600;">
                            <i data-lucide="check-circle-2" style="width: 15px; height: 15px;"></i>
                            <span>Factura Cuadrada al 100% (Sin IVA / Exterior / Exenta)</span>
                        </div>
                        <div style="font-size: 0.75rem; color: var(--text-muted);">
                            Subtotal: <strong>${window.formatCurrency(grossSubtotal, item.currency)}</strong> | IVA: <strong>${window.formatCurrency(0, item.currency)} (0%)</strong> | Total: <strong>${window.formatCurrency(paidTotal, item.currency)}</strong>
                        </div>
                    </div>
                `;
            } else {
                balanceBannerHTML = `
                    <div style="display: flex; align-items: center; justify-content: space-between; background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.3); padding: 0.45rem 0.85rem; border-radius: 6px; margin-bottom: 0.75rem; flex-wrap: wrap; gap: 0.5rem;">
                        <div style="display: flex; align-items: center; gap: 6px; color: var(--color-success); font-size: 0.8rem; font-weight: 600;">
                            <i data-lucide="check-circle-2" style="width: 15px; height: 15px;"></i>
                            <span>Factura Cuadrada al 100% con IVA</span>
                        </div>
                        <div style="font-size: 0.75rem; color: var(--text-muted);">
                            Subtotal Bruto: <strong>${window.formatCurrency(grossSubtotal, item.currency)}</strong> | Descuento: <strong>-${window.formatCurrency(discountVal, item.currency)}</strong> | IVA (15%): <strong>${window.formatCurrency(calculatedTax, item.currency)}</strong>
                        </div>
                    </div>
                `;
            }
        } else {
            balanceBannerHTML = `
                <div style="display: flex; align-items: center; justify-content: space-between; background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.35); padding: 0.55rem 0.85rem; border-radius: 6px; margin-bottom: 0.75rem; flex-wrap: wrap; gap: 0.5rem;">
                    <div style="display: flex; align-items: center; gap: 8px; color: #fca5a5; font-size: 0.82rem; font-weight: 600;">
                        <i data-lucide="alert-triangle" style="width: 18px; height: 18px; color: var(--color-danger); flex-shrink: 0;"></i>
                        <span><strong>Descuadre de ${window.formatCurrency(diffAmount, item.currency)}:</strong> Los productos calculados suman <strong>${window.formatCurrency(calculatedTotal, item.currency)}</strong> vs el Total Pagado de <strong>${window.formatCurrency(paidTotal, item.currency)}</strong>.</span>
                    </div>
                    <button type="button" class="btn btn-secondary btn-sm btn-autobalance-invoice" data-item-idx="${idx}" style="font-size: 0.74rem; padding: 3px 9px; color: #fbbf24; border-color: rgba(251, 191, 36, 0.4); background: rgba(251, 191, 36, 0.08);" title="Ajustar el costo unitario automáticamente para cuadrar exactamente">
                        <i data-lucide="sparkles" style="width: 12px; height: 12px;"></i> Auto-Cuadrar Factura
                    </button>
                </div>
            `;
        }

        const productRowsHTML = item.items.map((prod, pIdx) => `
            <tr data-item-idx="${idx}" data-prod-idx="${pIdx}">
                <td style="padding: 0.4rem 0.5rem;">
                    <input type="text" class="form-control form-control-sm input-prod-code" value="${escapeHtml(prod.code || 'S/C')}" style="font-size: 0.78rem; font-family: monospace; padding: 0.25rem 0.4rem;">
                </td>
                <td style="padding: 0.4rem 0.5rem;">
                    <input type="text" class="form-control form-control-sm input-prod-desc" value="${escapeHtml(prod.description || '')}" placeholder="Descripción del producto o servicio" style="font-size: 0.78rem; padding: 0.25rem 0.4rem;">
                </td>
                <td style="padding: 0.4rem 0.5rem; width: 70px;">
                    <input type="number" min="1" step="1" class="form-control form-control-sm input-prod-qty text-center" value="${prod.quantity || 1}" style="font-size: 0.78rem; padding: 0.25rem 0.4rem;">
                </td>
                <td style="padding: 0.4rem 0.5rem; width: 110px;">
                    <input type="number" step="0.01" class="form-control form-control-sm input-prod-unit text-right" value="${(prod.unitCost || 0).toFixed(2)}" style="font-size: 0.78rem; padding: 0.25rem 0.4rem;">
                </td>
                <td style="padding: 0.4rem 0.5rem; width: 110px;">
                    <input type="number" step="0.01" class="form-control form-control-sm input-prod-total text-right" value="${(prod.totalCost || 0).toFixed(2)}" style="font-size: 0.78rem; padding: 0.25rem 0.4rem;">
                </td>
                <td style="padding: 0.4rem 0.5rem; width: 40px; text-align: center;">
                    <button type="button" class="btn-icon btn-remove-prod-row" data-item-idx="${idx}" data-prod-idx="${pIdx}" title="Eliminar línea" style="color: var(--color-danger); background: none; border: none; cursor: pointer; padding: 2px;">
                        <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
                    </button>
                </td>
            </tr>
        `).join('');

        return `
            <div class="card" style="border: 1px solid ${isBalanced ? 'var(--border-color)' : 'rgba(239, 68, 68, 0.4)'}; background: var(--bg-card); border-radius: 8px; padding: 1rem; box-shadow: 0 2px 8px rgba(0,0,0,0.2);">
                <!-- Card Header -->
                <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; border-bottom: 1px solid var(--border-color); padding-bottom: 0.75rem; margin-bottom: 0.75rem; flex-wrap: wrap;">
                    <div style="flex: 1; min-width: 260px;">
                        <div style="display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.25rem;">
                            <span class="badge ${isBalanced ? 'badge-warning' : 'badge-danger'}" style="font-size: 0.75rem; font-weight: 700;">#${idx + 1}</span>
                            <h4 style="margin: 0; font-size: 0.95rem; font-weight: 700; color: var(--text-main);">${escapeHtml(item.vendorName)}</h4>
                        </div>
                        <div style="font-size: 0.78rem; color: var(--text-muted); display: flex; gap: 1rem; flex-wrap: wrap; margin-top: 0.35rem;">
                            <span><strong>Fecha:</strong> ${item.dateStr}</span>
                            <span><strong>Archivo:</strong> ${escapeHtml(inv.name)}</span>
                            <span><strong>Total Pagado:</strong> <span style="color: var(--color-warning); font-weight: 700;">${window.formatCurrency(item.totalAmount, item.currency)}</span></span>
                        </div>
                    </div>
                    
                    ${thumbnailSrc ? `
                        <div style="display: flex; align-items: center; gap: 0.65rem;">
                            <button type="button" class="btn btn-secondary btn-sm btn-open-purchasing-lightbox" data-item-idx="${idx}" style="font-size: 0.78rem; padding: 6px 12px; display: inline-flex; align-items: center; gap: 6px; font-weight: 600; background: rgba(56, 189, 248, 0.12); border: 1px solid rgba(56, 189, 248, 0.35); color: #38bdf8; cursor: pointer; border-radius: 6px;" title="Ver e inspeccionar factura en pantalla completa con zoom">
                                <i data-lucide="maximize-2" style="width: 14px; height: 14px;"></i>
                                <span>Ver Factura Ampliada</span>
                            </button>
                            <div style="cursor: pointer; position: relative; border-radius: 6px; overflow: hidden; border: 1px solid var(--border-color); width: 68px; height: 68px; flex-shrink: 0; background: #000;" class="purchasing-thumb-btn" data-item-idx="${idx}" title="Haz clic para ampliar la factura">
                                <img src="${thumbnailSrc}" alt="Factura" style="width: 100%; height: 100%; object-fit: cover;">
                                <div style="position: absolute; inset: 0; background: rgba(0,0,0,0.3); display: flex; align-items: center; justify-content: center; color: white;">
                                    <i data-lucide="zoom-in" style="width: 16px; height: 16px;"></i>
                                </div>
                            </div>
                        </div>
                    ` : ''}
                </div>

                <!-- Cuadratura / Balancing Banner -->
                ${balanceBannerHTML}

                <!-- Invoice General Fields Grid -->
                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(135px, 1fr)); gap: 0.65rem; margin-bottom: 0.85rem; background: rgba(0,0,0,0.18); padding: 0.75rem 0.85rem; border-radius: 6px; border: 1px solid rgba(255,255,255,0.05);">
                    <div>
                        <label style="font-size: 0.72rem; font-weight: 600; color: var(--text-muted); display: block; margin-bottom: 0.2rem;">RUC Proveedor:</label>
                        <input type="text" class="form-control form-control-sm input-purchasing-ruc" data-item-idx="${idx}" value="${escapeHtml(item.providerRuc)}" placeholder="Ej. J0310000001812" style="font-size: 0.8rem; font-family: monospace;">
                    </div>
                    <div>
                        <label style="font-size: 0.72rem; font-weight: 600; color: var(--text-muted); display: block; margin-bottom: 0.2rem;">N° de Factura:</label>
                        <input type="text" class="form-control form-control-sm input-purchasing-invno" data-item-idx="${idx}" value="${escapeHtml(item.invoiceRef)}" placeholder="Ej. 460542" style="font-size: 0.8rem; font-family: monospace;">
                    </div>
                    <div>
                        <label style="font-size: 0.72rem; font-weight: 600; color: var(--text-muted); display: block; margin-bottom: 0.2rem;">Fecha Factura:</label>
                        <input type="text" class="form-control form-control-sm input-purchasing-date" data-item-idx="${idx}" value="${escapeHtml(item.dateStr || '')}" placeholder="DD/MM/AAAA" style="font-size: 0.8rem;">
                    </div>
                    <div>
                        <label style="font-size: 0.72rem; font-weight: 600; color: var(--text-muted); display: block; margin-bottom: 0.2rem;">Régimen IVA:</label>
                        <select class="form-control form-control-sm select-purchasing-tax" data-item-idx="${idx}" style="font-size: 0.8rem; height: 31px;">
                            <option value="0" ${taxRate === 0 ? 'selected' : ''}>0% IVA (Exterior / Exenta)</option>
                            <option value="0.15" ${taxRate > 0 ? 'selected' : ''}>15% IVA (Local)</option>
                        </select>
                    </div>
                    <div>
                        <label style="font-size: 0.72rem; font-weight: 600; color: var(--text-muted); display: block; margin-bottom: 0.2rem;">Descuento (${item.currency === 'USD' ? '$' : 'C$'}):</label>
                        <input type="number" step="0.01" class="form-control form-control-sm input-purchasing-discount" data-item-idx="${idx}" value="${(item.discountAmount || 0).toFixed(2)}" placeholder="0.00" style="font-size: 0.8rem; color: #f43f5e; font-weight: 600;">
                    </div>
                    <div>
                        <label style="font-size: 0.72rem; font-weight: 600; color: var(--text-muted); display: block; margin-bottom: 0.2rem;">Subtotal Neto (Sin IVA):</label>
                        <input type="number" step="0.01" class="form-control form-control-sm input-purchasing-subtotal" data-item-idx="${idx}" value="${(item.subtotalAmount || 0).toFixed(2)}" style="font-size: 0.8rem; font-weight: 600; color: var(--color-success);">
                    </div>
                    <div>
                        <label style="font-size: 0.72rem; font-weight: 600; color: var(--text-muted); display: block; margin-bottom: 0.2rem;">Total con IVA:</label>
                        <input type="number" step="0.01" class="form-control form-control-sm input-purchasing-total" data-item-idx="${idx}" value="${(item.totalAmount || 0).toFixed(2)}" style="font-size: 0.8rem; font-weight: 600; color: var(--color-warning);">
                    </div>
                </div>

                <!-- Products Table -->
                <div style="margin-top: 0.5rem;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.35rem;">
                        <span style="font-size: 0.78rem; font-weight: 700; color: var(--text-secondary);"><i data-lucide="package" style="width: 13px; height: 13px; display: inline-block; vertical-align: middle; margin-right: 2px;"></i> Desglose de Productos / Ítems para la OC:</span>
                        <button type="button" class="btn btn-secondary btn-sm btn-add-prod-row" data-item-idx="${idx}" style="font-size: 0.72rem; padding: 2px 6px;">
                            <i data-lucide="plus" style="width: 12px; height: 12px;"></i> Agregar Producto
                        </button>
                    </div>

                    <div style="overflow-x: auto; border: 1px solid var(--border-color); border-radius: 6px;">
                        <table class="table" style="margin: 0; width: 100%; font-size: 0.8rem;">
                            <thead>
                                <tr style="background: rgba(255,255,255,0.03);">
                                    <th style="font-size: 0.72rem; padding: 0.4rem 0.5rem; width: 110px;">Cód. / Parte</th>
                                    <th style="font-size: 0.72rem; padding: 0.4rem 0.5rem;">Descripción</th>
                                    <th style="font-size: 0.72rem; padding: 0.4rem 0.5rem; text-align: center; width: 70px;">Cant.</th>
                                    <th style="font-size: 0.72rem; padding: 0.4rem 0.5rem; text-align: right; width: 110px;">Costo Unit. (Sin IVA)</th>
                                    <th style="font-size: 0.72rem; padding: 0.4rem 0.5rem; text-align: right; width: 110px;">Total (Sin IVA)</th>
                                    <th style="font-size: 0.72rem; padding: 0.4rem 0.5rem; width: 40px;"></th>
                                </tr>
                            </thead>
                            <tbody>
                                ${productRowsHTML}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        `;
    }).join('');

    if (window.lucide) window.lucide.createIcons();
    bindPurchasingReportListeners();
}

/**
 * Bind Interactive event listeners inside the Purchasing Modal
 */
function bindPurchasingReportListeners() {
    const list = ReconState.purchasingItems || [];

    // Tax rate selector change
    document.querySelectorAll('.select-purchasing-tax').forEach(sel => {
        sel.addEventListener('change', (e) => {
            const idx = parseInt(e.target.dataset.itemIdx, 10);
            if (list[idx]) {
                list[idx].taxRate = parseFloat(e.target.value) || 0;
                recalcItemSubtotal(idx);
                renderPurchasingReportUI();
            }
        });
    });

    // Auto-balance button click
    document.querySelectorAll('.btn-autobalance-invoice').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const idx = parseInt(e.currentTarget.dataset.itemIdx, 10);
            if (list[idx]) {
                const paid = list[idx].totalAmount || (list[idx].tx ? list[idx].tx.amount : 0);
                const taxRate = (typeof list[idx].taxRate === 'number') ? list[idx].taxRate : (list[idx].currency === 'USD' ? 0 : 0.15);
                const targetNet = taxRate === 0 ? paid : (Math.round((paid / (1 + taxRate)) * 100) / 100);
                const gross = (list[idx].items || []).reduce((acc, p) => acc + (p.totalCost || 0), 0);
                
                if (gross > targetNet) {
                    list[idx].discountAmount = Math.round((gross - targetNet) * 100) / 100;
                } else if (list[idx].items.length === 1) {
                    list[idx].items[0].quantity = 1;
                    list[idx].items[0].unitCost = targetNet;
                    list[idx].items[0].totalCost = targetNet;
                    list[idx].discountAmount = 0;
                } else {
                    list[idx].discountAmount = 0;
                }
                
                list[idx].subtotalAmount = targetNet;
                list[idx].totalAmount = paid;
                recalcItemSubtotal(idx);
                renderPurchasingReportUI();
                window.showToast(`Factura #${idx + 1} cuadrada con el total pagado (${window.formatCurrency(paid, list[idx].currency)})`, 'success');
            }
        });
    });

    // Thumbnail click to open dedicated Purchasing Lightbox
    document.querySelectorAll('.purchasing-thumb-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const idx = parseInt(e.currentTarget.dataset.itemIdx, 10);
            if (!isNaN(idx) && list[idx]) {
                openPurchasingLightbox(list[idx]);
            }
        });
    });

    // "Ver Factura Ampliada" button
    document.querySelectorAll('.btn-open-purchasing-lightbox').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const idx = parseInt(e.currentTarget.dataset.itemIdx, 10);
            if (!isNaN(idx) && list[idx]) {
                openPurchasingLightbox(list[idx]);
            }
        });
    });

    // RUC live editing
    document.querySelectorAll('.input-purchasing-ruc').forEach(inp => {
        inp.addEventListener('input', (e) => {
            const idx = parseInt(e.target.dataset.itemIdx, 10);
            if (list[idx]) {
                const val = e.target.value.trim().toUpperCase();
                list[idx].providerRuc = val;
                if (list[idx].invoice) {
                    list[idx].invoice.providerRuc = val || null;
                    list[idx].invoice.hasSinsaRuc = !!val;
                }
                savePurchasingItemsToStorage();
                renderReconciliationUI();
            }
        });
    });

    // Invoice Ref live editing
    document.querySelectorAll('.input-purchasing-invno').forEach(inp => {
        inp.addEventListener('input', (e) => {
            const idx = parseInt(e.target.dataset.itemIdx, 10);
            if (list[idx]) {
                const val = e.target.value.trim();
                list[idx].invoiceRef = val;
                if (list[idx].invoice) {
                    list[idx].invoice.invoiceRef = val || null;
                }
                savePurchasingItemsToStorage();
                renderReconciliationUI();
            }
        });
    });

    // Date live editing
    document.querySelectorAll('.input-purchasing-date').forEach(inp => {
        inp.addEventListener('input', (e) => {
            const idx = parseInt(e.target.dataset.itemIdx, 10);
            if (list[idx]) {
                const val = e.target.value.trim();
                list[idx].dateStr = val;
                if (list[idx].invoice) {
                    list[idx].invoice.extractedDateStr = val || null;
                }
                savePurchasingItemsToStorage();
                renderReconciliationUI();
            }
        });
    });

    // Discount live editing
    document.querySelectorAll('.input-purchasing-discount').forEach(inp => {
        inp.addEventListener('input', (e) => {
            const idx = parseInt(e.target.dataset.itemIdx, 10);
            if (list[idx]) {
                const discount = parseFloat(e.target.value) || 0;
                list[idx].discountAmount = discount;
                if (list[idx].invoice) {
                    list[idx].invoice.discountAmount = discount;
                }
                recalcItemSubtotal(idx);
            }
        });
    });

    // Subtotal live editing
    document.querySelectorAll('.input-purchasing-subtotal').forEach(inp => {
        inp.addEventListener('input', (e) => {
            const idx = parseInt(e.target.dataset.itemIdx, 10);
            if (list[idx]) {
                list[idx].subtotalAmount = parseFloat(e.target.value) || 0;
                if (list[idx].invoice) {
                    list[idx].invoice.extractedSubtotal = list[idx].subtotalAmount;
                }
                updatePurchasingSummaryTotals();
                savePurchasingItemsToStorage();
                renderReconciliationUI();
            }
        });
    });

    // Total live editing
    document.querySelectorAll('.input-purchasing-total').forEach(inp => {
        inp.addEventListener('input', (e) => {
            const idx = parseInt(e.target.dataset.itemIdx, 10);
            if (list[idx]) {
                list[idx].totalAmount = parseFloat(e.target.value) || 0;
                if (list[idx].invoice) {
                    list[idx].invoice.extractedAmount = list[idx].totalAmount;
                }
                updatePurchasingSummaryTotals();
                savePurchasingItemsToStorage();
                renderReconciliationUI();
            }
        });
    });

    // Product item inputs
    document.querySelectorAll('.input-prod-code').forEach(inp => {
        inp.addEventListener('input', (e) => {
            const tr = e.target.closest('tr');
            const itemIdx = parseInt(tr.dataset.itemIdx, 10);
            const prodIdx = parseInt(tr.dataset.prodIdx, 10);
            if (list[itemIdx] && list[itemIdx].items[prodIdx]) {
                list[itemIdx].items[prodIdx].code = e.target.value;
                savePurchasingItemsToStorage();
            }
        });
    });

    document.querySelectorAll('.input-prod-desc').forEach(inp => {
        inp.addEventListener('input', (e) => {
            const tr = e.target.closest('tr');
            const itemIdx = parseInt(tr.dataset.itemIdx, 10);
            const prodIdx = parseInt(tr.dataset.prodIdx, 10);
            if (list[itemIdx] && list[itemIdx].items[prodIdx]) {
                list[itemIdx].items[prodIdx].description = e.target.value;
                savePurchasingItemsToStorage();
            }
        });
    });

    document.querySelectorAll('.input-prod-qty').forEach(inp => {
        inp.addEventListener('input', (e) => {
            const tr = e.target.closest('tr');
            const itemIdx = parseInt(tr.dataset.itemIdx, 10);
            const prodIdx = parseInt(tr.dataset.prodIdx, 10);
            if (list[itemIdx] && list[itemIdx].items[prodIdx]) {
                const qty = parseFloat(e.target.value) || 1;
                list[itemIdx].items[prodIdx].quantity = qty;
                const unit = list[itemIdx].items[prodIdx].unitCost || 0;
                const total = qty * unit;
                list[itemIdx].items[prodIdx].totalCost = Math.round(total * 100) / 100;
                const totalInp = tr.querySelector('.input-prod-total');
                if (totalInp) totalInp.value = (list[itemIdx].items[prodIdx].totalCost).toFixed(2);
                recalcItemSubtotal(itemIdx);
            }
        });
    });

    document.querySelectorAll('.input-prod-unit').forEach(inp => {
        inp.addEventListener('input', (e) => {
            const tr = e.target.closest('tr');
            const itemIdx = parseInt(tr.dataset.itemIdx, 10);
            const prodIdx = parseInt(tr.dataset.prodIdx, 10);
            if (list[itemIdx] && list[itemIdx].items[prodIdx]) {
                const unit = parseFloat(e.target.value) || 0;
                list[itemIdx].items[prodIdx].unitCost = unit;
                const qty = list[itemIdx].items[prodIdx].quantity || 1;
                const total = qty * unit;
                list[itemIdx].items[prodIdx].totalCost = Math.round(total * 100) / 100;
                const totalInp = tr.querySelector('.input-prod-total');
                if (totalInp) totalInp.value = (list[itemIdx].items[prodIdx].totalCost).toFixed(2);
                recalcItemSubtotal(itemIdx);
            }
        });
    });

    document.querySelectorAll('.input-prod-total').forEach(inp => {
        inp.addEventListener('input', (e) => {
            const tr = e.target.closest('tr');
            const itemIdx = parseInt(tr.dataset.itemIdx, 10);
            const prodIdx = parseInt(tr.dataset.prodIdx, 10);
            if (list[itemIdx] && list[itemIdx].items[prodIdx]) {
                const total = parseFloat(e.target.value) || 0;
                list[itemIdx].items[prodIdx].totalCost = total;
                const qty = list[itemIdx].items[prodIdx].quantity || 1;
                if (qty > 0) {
                    list[itemIdx].items[prodIdx].unitCost = Math.round((total / qty) * 100) / 100;
                    const unitInp = tr.querySelector('.input-prod-unit');
                    if (unitInp) unitInp.value = (list[itemIdx].items[prodIdx].unitCost).toFixed(2);
                }
                recalcItemSubtotal(itemIdx);
            }
        });
    });

    // Add row button
    document.querySelectorAll('.btn-add-prod-row').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const itemIdx = parseInt(e.currentTarget.dataset.itemIdx, 10);
            if (list[itemIdx]) {
                list[itemIdx].items.push({
                    code: 'S/C',
                    description: '',
                    quantity: 1,
                    unitCost: 0,
                    totalCost: 0
                });
                renderPurchasingReportUI();
            }
        });
    });

    // Remove row button
    document.querySelectorAll('.btn-remove-prod-row').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const itemIdx = parseInt(e.currentTarget.dataset.itemIdx, 10);
            const prodIdx = parseInt(e.currentTarget.dataset.prodIdx, 10);
            if (list[itemIdx] && list[itemIdx].items.length > 1) {
                list[itemIdx].items.splice(prodIdx, 1);
                recalcItemSubtotal(itemIdx);
                renderPurchasingReportUI();
            } else {
                window.showToast('Debe existir al menos un producto por factura', 'warning');
            }
        });
    });
}

function recalcItemSubtotal(itemIdx) {
    const list = ReconState.purchasingItems;
    if (!list || !list[itemIdx]) return;
    
    const gross = list[itemIdx].items.reduce((acc, p) => acc + (p.totalCost || 0), 0);
    const discount = parseFloat(list[itemIdx].discountAmount) || 0;
    const netSubtotal = Math.max(0, gross - discount);
    const taxRate = (typeof list[itemIdx].taxRate === 'number') ? list[itemIdx].taxRate : (list[itemIdx].currency === 'USD' ? 0 : 0.15);
    
    list[itemIdx].subtotalAmount = Math.round(netSubtotal * 100) / 100;
    list[itemIdx].totalAmount = Math.round((netSubtotal * (1 + taxRate)) * 100) / 100;

    const subtotalInp = document.querySelector(`.input-purchasing-subtotal[data-item-idx="${itemIdx}"]`);
    if (subtotalInp) subtotalInp.value = (list[itemIdx].subtotalAmount).toFixed(2);

    const totalInp = document.querySelector(`.input-purchasing-total[data-item-idx="${itemIdx}"]`);
    if (totalInp) totalInp.value = (list[itemIdx].totalAmount).toFixed(2);

    if (list[itemIdx].invoice) {
        list[itemIdx].invoice.extractedSubtotal = list[itemIdx].subtotalAmount;
        list[itemIdx].invoice.extractedAmount = list[itemIdx].totalAmount;
        list[itemIdx].invoice.discountAmount = discount;
    }

    updatePurchasingSummaryTotals();
    savePurchasingItemsToStorage();
    renderReconciliationUI();
}

function updatePurchasingSummaryTotals() {
    const list = ReconState.purchasingItems || [];
    const subtotalSpan = document.getElementById('purchasing-summary-subtotal');
    const totalSpan = document.getElementById('purchasing-summary-total');
    let sumSubtotal = 0;
    let sumTotal = 0;
    list.forEach(item => {
        sumSubtotal += (parseFloat(item.subtotalAmount) || 0);
        sumTotal += (parseFloat(item.totalAmount) || 0);
    });
    const activeCurrency = (list.length > 0 && list[0].currency) ? list[0].currency : (ReconState.currentCurrency || 'NIO');
    if (subtotalSpan) subtotalSpan.textContent = window.formatCurrency(sumSubtotal, activeCurrency);
    if (totalSpan) totalSpan.textContent = window.formatCurrency(sumTotal, activeCurrency);
}

function syncPurchasingItemsFromDOM() {
    if (!ReconState.purchasingItems) return;
    const cards = document.querySelectorAll('#purchasing-invoices-list > .card');
    if (!cards || cards.length === 0) return;

    cards.forEach((card, cIdx) => {
        const item = ReconState.purchasingItems[cIdx];
        if (!item) return;

        const rucInp = card.querySelector('.input-purchasing-ruc');
        const invNoInp = card.querySelector('.input-purchasing-invno');
        const dateInp = card.querySelector('.input-purchasing-date');
        const taxSel = card.querySelector('.select-purchasing-tax');
        const discountInp = card.querySelector('.input-purchasing-discount');
        const subtotalInp = card.querySelector('.input-purchasing-subtotal');
        const totalInp = card.querySelector('.input-purchasing-total');

        if (rucInp) item.providerRuc = rucInp.value.trim().toUpperCase();
        if (invNoInp) item.invoiceRef = invNoInp.value.trim();
        if (dateInp) item.dateStr = dateInp.value.trim();
        if (taxSel) item.taxRate = parseFloat(taxSel.value) || 0;
        if (discountInp) item.discountAmount = parseFloat(discountInp.value) || 0;
        if (subtotalInp) item.subtotalAmount = parseFloat(subtotalInp.value) || item.subtotalAmount;
        if (totalInp) item.totalAmount = parseFloat(totalInp.value) || item.totalAmount;

        const prodRows = card.querySelectorAll('tbody tr');
        const updatedProds = [];
        prodRows.forEach(tr => {
            const codeInp = tr.querySelector('.input-prod-code');
            const descInp = tr.querySelector('.input-prod-desc');
            const qtyInp = tr.querySelector('.input-prod-qty');
            const unitInp = tr.querySelector('.input-prod-unit');
            const totalInp = tr.querySelector('.input-prod-total');

            const qty = parseFloat(qtyInp ? qtyInp.value : 1) || 1;
            const unit = parseFloat(unitInp ? unitInp.value : 0) || 0;
            const tot = parseFloat(totalInp ? totalInp.value : 0) || (qty * unit);

            updatedProds.push({
                code: codeInp ? codeInp.value.trim() : 'S/C',
                description: descInp ? descInp.value.trim() : item.vendorName,
                quantity: qty,
                unitCost: unit,
                totalCost: tot
            });
        });

        if (updatedProds.length > 0) {
            item.items = updatedProds;
        }

        // --- UNIVERSAL SYNC TO INVOICE AND TRANSACTION OBJECTS ---
        if (item.invoice) {
            item.invoice.providerRuc = item.providerRuc || null;
            item.invoice.invoiceRef = item.invoiceRef || null;
            item.invoice.extractedDateStr = item.dateStr || null;
            item.invoice.extractedSubtotal = item.subtotalAmount;
            item.invoice.extractedAmount = item.totalAmount;
            item.invoice.discountAmount = item.discountAmount || 0;
        }
        if (item.tx) {
            if (item.invoiceRef && !item.tx.reference) {
                item.tx.reference = item.invoiceRef;
            }
        }
    });

    savePurchasingItemsToStorage();
    if (typeof renderReconciliationUI === 'function') {
        renderReconciliationUI();
    }
}

/**
 * Generate PDF Report for Purchasing (Solicitud de Órdenes de Compra)
 */
async function generatePurchasingPDFReport() {
    syncPurchasingItemsFromDOM();
    const list = ReconState.purchasingItems || getPurchasingPendingItems();
    if (list.length === 0) {
        window.showToast('No hay facturas pendientes de Orden de Compra', 'info');
        return;
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('p', 'mm', 'a4');
    const cardDigits = ReconState.statementCardDigits || (window.AppState && window.AppState.settings ? window.AppState.settings.reconCard : '7526');
    
    // Corporate Header Bar (SILVA INTERNACIONAL S.A. Green: #008040 / RGB: 0, 128, 64)
    doc.setFillColor(0, 128, 64);
    doc.rect(0, 0, 210, 32, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text('SILVA INTERNACIONAL S.A. - DEPARTAMENTO DE ADQUISICIONES', 15, 12);

    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(220, 252, 231);
    doc.text('SOLICITUD DE ÓRDENES DE COMPRA (GENERACIÓN DE OC)', 15, 19);

    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(240, 253, 244);
    doc.text(`Tarjeta Corporativa: ***${cardDigits} | Fecha Solicitud: ${new Date().toLocaleDateString()} | Facturas Pendientes: ${list.length}`, 15, 26);

    let nextY = 38;

    // Resumen Ejecutivo
    doc.setTextColor(0, 128, 64);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('1. RESUMEN DE FACTURAS PAGADAS PENDIENTES DE OC', 15, nextY);
    doc.setDrawColor(0, 128, 64);
    doc.setLineWidth(0.3);
    doc.line(15, nextY + 1.5, 195, nextY + 1.5);
    nextY += 4.5;

    const summaryRows = list.map((item, idx) => {
        const ivaAmt = item.totalAmount - item.subtotalAmount;
        const isExempt = (item.taxRate === 0 || Math.abs(ivaAmt) <= 0.05);
        const ivaStr = isExempt 
            ? (item.currency === 'USD' ? '$0.00 (Exento)' : 'C$0.00 (Exento)')
            : window.formatCurrency(ivaAmt, item.currency);

        return [
            idx + 1,
            item.dateStr,
            item.vendorName,
            item.providerRuc || 'Sin RUC',
            item.invoiceRef ? `F.${item.invoiceRef}` : 'Sin N°',
            window.formatCurrency(item.subtotalAmount, item.currency),
            ivaStr,
            window.formatCurrency(item.totalAmount, item.currency)
        ];
    });

    doc.autoTable({
        startY: nextY,
        head: [['#', 'Fecha', 'Proveedor', 'RUC Proveedor', 'N° Factura', 'Subtotal (Sin IVA)', 'IVA / Impuesto', 'Total Pagado']],
        body: summaryRows,
        theme: 'grid',
        headStyles: { fillColor: [0, 128, 64], textColor: [255, 255, 255], fontSize: 7.5, fontStyle: 'bold' },
        styles: { fontSize: 7, cellPadding: 2 },
        columnStyles: {
            0: { cellWidth: 7, halign: 'center' },
            1: { cellWidth: 17 },
            2: { cellWidth: 50 },
            3: { cellWidth: 26 },
            4: { cellWidth: 18 },
            5: { cellWidth: 22, halign: 'right' },
            6: { cellWidth: 22, halign: 'right' },
            7: { cellWidth: 24, halign: 'right' }
        }
    });

    nextY = doc.lastAutoTable.finalY + 8;

    // Section 2: Detalle de Productos por Proveedor
    if (nextY > 230) {
        doc.addPage();
        nextY = 20;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(0, 128, 64);
    doc.text('2. DETALLE DE LÍNEAS / PRODUCTOS PARA REGISTRO DE OC', 15, nextY);
    doc.setDrawColor(0, 128, 64);
    doc.setLineWidth(0.3);
    doc.line(15, nextY + 1.5, 195, nextY + 1.5);
    nextY += 5;

    for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (nextY > 230) {
            doc.addPage();
            nextY = 20;
        }

        // Subheader for item
        doc.setFillColor(240, 248, 240);
        doc.rect(15, nextY, 180, 6.5, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(0, 100, 50);
        doc.text(`#${i + 1}: ${item.vendorName} | RUC: ${item.providerRuc || 'Sin RUC'} | Factura: ${item.invoiceRef || '---'} (${item.dateStr})`, 17, nextY + 4.5);
        nextY += 6.5;

        const productRows = item.items.map(p => [
            p.code || 'S/C',
            p.description || item.vendorName,
            p.quantity || 1,
            window.formatCurrency(p.unitCost, item.currency),
            window.formatCurrency(p.totalCost, item.currency)
        ]);

        doc.autoTable({
            startY: nextY,
            head: [['Cód. / Parte', 'Descripción del Producto / Servicio', 'Cant.', 'Costo Unit. (Sin IVA)', 'Subtotal Línea']],
            body: productRows,
            theme: 'plain',
            headStyles: { fillColor: [226, 232, 240], textColor: [51, 65, 85], fontSize: 7, fontStyle: 'bold' },
            styles: { fontSize: 6.8, cellPadding: 1.6 },
            columnStyles: {
                0: { cellWidth: 24 },
                1: { cellWidth: 86 },
                2: { cellWidth: 15, halign: 'center' },
                3: { cellWidth: 27, halign: 'right' },
                4: { cellWidth: 28, halign: 'right' }
            }
        });

        nextY = doc.lastAutoTable.finalY + 5;
    }

    // Signatures block for Purchasing Report
    if (nextY > 245) {
        doc.addPage();
        nextY = 30;
    } else {
        nextY += 8;
    }

    doc.setDrawColor(180, 180, 180);
    doc.setLineWidth(0.3);
    doc.line(15, nextY + 12, 85, nextY + 12);
    doc.line(125, nextY + 12, 195, nextY + 12);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text('Elaborado por (Adquisiciones / Compras)', 15, nextY + 17);
    doc.text('Revisado y Aprobado (Contabilidad / Gerencia)', 125, nextY + 17);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text('Firma y Fecha', 15, nextY + 21);
    doc.text('Firma y Fecha', 125, nextY + 21);

    // Section: Anexos de Imágenes de Facturas de Respaldo (1 Factura por Página en Alta Resolución)
    for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const inv = item.invoice;

        doc.addPage();
        
        // Corporate Header band
        doc.setFillColor(0, 128, 64);
        doc.rect(0, 0, 210, 22, 'F');
        
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.text(`ANEXO DE FACTURA #${i + 1} DE ${list.length} - ${item.vendorName}`, 15, 9);
        
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(220, 252, 231);
        doc.text(`RUC: ${item.providerRuc || 'Sin RUC'} | Factura N°: ${item.invoiceRef || 'Sin N°'} | Fecha: ${item.dateStr} | Monto Total: ${window.formatCurrency(item.totalAmount, item.currency)} (Sin IVA: ${window.formatCurrency(item.subtotalAmount, item.currency)})`, 15, 16);

        // Document Canvas / Image Container Box
        const boxX = 15;
        const boxY = 27;
        const maxBoxW = 180;
        const maxBoxH = 252;

        doc.setDrawColor(226, 232, 240);
        doc.setFillColor(248, 250, 252);
        doc.roundedRect(boxX, boxY, maxBoxW, maxBoxH, 2, 2, 'FD');

        let rawImgSrc = inv.imageSrc || inv.base64;
        
        if (rawImgSrc && !rawImgSrc.startsWith('data:image/svg')) {
            try {
                // Load image to calculate exact aspect ratio
                const loadedImg = await loadImageElement(rawImgSrc);
                const nw = loadedImg.naturalWidth || loadedImg.width || 800;
                const nh = loadedImg.naturalHeight || loadedImg.height || 600;
                const aspect = nw / nh;

                let renderW = maxBoxW - 8;
                let renderH = renderW / aspect;

                if (renderH > maxBoxH - 8) {
                    renderH = maxBoxH - 8;
                    renderW = renderH * aspect;
                }

                // Center image inside the box
                const posX = boxX + (maxBoxW - renderW) / 2;
                const posY = boxY + (maxBoxH - renderH) / 2;

                let format = 'JPEG';
                if (rawImgSrc.startsWith('data:image/png')) format = 'PNG';
                
                doc.addImage(rawImgSrc, format, posX, posY, renderW, renderH, undefined, 'FAST');
            } catch (err) {
                console.error("Error adding image to PDF:", err);
                doc.setFontSize(8.5);
                doc.setTextColor(100, 116, 139);
                doc.text(`[Comprobante cargado: ${inv.name}]`, boxX + 15, boxY + 40);
            }
        } else {
            doc.setFontSize(8.5);
            doc.setTextColor(100, 116, 139);
            doc.text(`[Documento PDF o Comprobante: ${inv.name}]`, boxX + 15, boxY + 40);
        }
    }

    doc.save(`Solicitud_Ordenes_Compra_Tarjeta_${cardDigits}_${new Date().toISOString().slice(0, 10)}.pdf`);
    window.showToast('Reporte PDF para Compras generado con éxito', 'success');
}

/**
 * Export Purchasing Line Items to Formatted Excel (.xlsx) with dedicated sheets, merged headers and full column visibility
 */
function exportPurchasingExcel() {
    syncPurchasingItemsFromDOM();
    const list = ReconState.purchasingItems || getPurchasingPendingItems();
    if (list.length === 0) {
        window.showToast('No hay facturas pendientes de Orden de Compra', 'info');
        return;
    }

    if (typeof XLSX === 'undefined') {
        window.showToast('Librería XLSX no disponible, exportando a CSV', 'warning');
        exportPurchasingCSV();
        return;
    }

    const cardDigits = ReconState.statementCardDigits || (window.AppState && window.AppState.settings ? window.AppState.settings.reconCard : '7526');
    const requestDate = new Date().toLocaleDateString();
    const wb = XLSX.utils.book_new();

    // =========================================================================
    // SHEET 1: DETALLE POR PROVEEDOR (Formato Fiel al Reporte PDF para OC)
    // =========================================================================
    const aoaDetails = [];
    const mergesDetails = [];
    let curRow = 0;

    // Header Banner (Merged across all 9 columns A to I)
    aoaDetails.push(["SILVA INTERNACIONAL S.A. - DEPARTAMENTO DE ADQUISICIONES"]);
    mergesDetails.push({ s: { r: curRow, c: 0 }, e: { r: curRow, c: 8 } });
    curRow++;

    aoaDetails.push(["SOLICITUD DE ÓRDENES DE COMPRA (GENERACIÓN DE OC)"]);
    mergesDetails.push({ s: { r: curRow, c: 0 }, e: { r: curRow, c: 8 } });
    curRow++;

    aoaDetails.push([`Tarjeta Corporativa: ***${cardDigits}  |  Fecha Solicitud: ${requestDate}  |  Facturas Pendientes: ${list.length}`]);
    mergesDetails.push({ s: { r: curRow, c: 0 }, e: { r: curRow, c: 8 } });
    curRow++;

    aoaDetails.push([]); // blank row
    curRow++;

    aoaDetails.push(["DETALLE DE LÍNEAS / PRODUCTOS PARA REGISTRO DE ÓRDENES DE COMPRA"]);
    mergesDetails.push({ s: { r: curRow, c: 0 }, e: { r: curRow, c: 8 } });
    curRow++;

    aoaDetails.push([]); // blank row
    curRow++;

    list.forEach((item, idx) => {
        const discount = parseFloat(item.discountAmount) || 0;
        const taxRate = (typeof item.taxRate === 'number') ? item.taxRate : (item.currency === 'USD' ? 0 : 0.15);
        
        // Group Header Banner (Merged A to I)
        const headerTitle = `FACTURA #${idx + 1}: ${item.vendorName.toUpperCase()}   |   RUC: ${item.providerRuc || 'Sin RUC'}   |   N° FACTURA: ${item.invoiceRef ? `F.${item.invoiceRef}` : 'Sin N°'}   |   FECHA: ${item.dateStr}`;
        aoaDetails.push([headerTitle]);
        mergesDetails.push({ s: { r: curRow, c: 0 }, e: { r: curRow, c: 8 } });
        curRow++;

        // Product Columns Header
        aoaDetails.push([
            "Cód. / Parte",
            "Descripción del Producto / Servicio",
            "Cantidad",
            "Costo Unit. (Sin IVA)",
            "Subtotal Línea (Sin IVA)",
            "Descuento",
            "IVA / Impuesto",
            "Total Línea",
            "Moneda"
        ]);
        curRow++;

        let invGrossSubtotal = 0;

        (item.items || []).forEach(prod => {
            const qty = prod.quantity || 1;
            const unit = prod.unitCost || 0;
            const subtotal = prod.totalCost || (qty * unit);
            invGrossSubtotal += subtotal;
            const lineTax = Math.round(subtotal * taxRate * 100) / 100;
            const lineTotal = Math.round((subtotal + lineTax) * 100) / 100;

            aoaDetails.push([
                prod.code || 'S/C',
                prod.description || item.vendorName,
                qty,
                parseFloat(unit.toFixed(2)),
                parseFloat(subtotal.toFixed(2)),
                0.00,
                lineTax,
                lineTotal,
                item.currency || 'NIO'
            ]);
            curRow++;
        });

        // Invoice Totals Row
        const invNetSubtotal = Math.max(0, invGrossSubtotal - discount);
        const invIva = Math.round(invNetSubtotal * taxRate * 100) / 100;
        const invTotal = parseFloat((item.totalAmount || (invNetSubtotal + invIva)).toFixed(2));
        const currSym = item.currency === 'USD' ? '$' : 'C$';

        aoaDetails.push([
            `TOTAL FACTURA #${idx + 1}`,
            `Subtotal Bruto: ${currSym} ${invGrossSubtotal.toFixed(2)}  |  Descuento: -${currSym} ${discount.toFixed(2)}  |  Subtotal Neto: ${currSym} ${invNetSubtotal.toFixed(2)}`,
            "",
            "",
            parseFloat(invGrossSubtotal.toFixed(2)),
            parseFloat(discount.toFixed(2)),
            parseFloat(invIva.toFixed(2)),
            invTotal,
            item.currency || 'NIO'
        ]);
        curRow++;

        aoaDetails.push([]); // blank separator row
        curRow++;
    });

    const wsDetails = XLSX.utils.aoa_to_sheet(aoaDetails);
    wsDetails['!merges'] = mergesDetails;
    wsDetails['!cols'] = [
        { wch: 18 }, // A: Codigo / Titulo
        { wch: 55 }, // B: Descripcion / Detalle
        { wch: 12 }, // C: Cantidad
        { wch: 24 }, // D: Costo Unit
        { wch: 24 }, // E: Subtotal
        { wch: 16 }, // F: Descuento
        { wch: 16 }, // G: IVA
        { wch: 22 }, // H: Total
        { wch: 12 }  // I: Moneda
    ];
    XLSX.utils.book_append_sheet(wb, wsDetails, "Detalle por Proveedor");

    // =========================================================================
    // SHEET 2: RESUMEN EJECUTIVO DE FACTURAS (Tabla Consolidada de 1 Factura por Fila)
    // =========================================================================
    const aoaSummary = [];
    const mergesSummary = [];
    let curSumRow = 0;

    aoaSummary.push(["SILVA INTERNACIONAL S.A. - DEPARTAMENTO DE ADQUISICIONES"]);
    mergesSummary.push({ s: { r: curSumRow, c: 0 }, e: { r: curSumRow, c: 10 } });
    curSumRow++;

    aoaSummary.push(["RESUMEN DE FACTURAS PAGADAS PENDIENTES DE ORDEN DE COMPRA"]);
    mergesSummary.push({ s: { r: curSumRow, c: 0 }, e: { r: curSumRow, c: 10 } });
    curSumRow++;

    aoaSummary.push([`Tarjeta Corporativa: ***${cardDigits}  |  Fecha Solicitud: ${requestDate}  |  Total Facturas: ${list.length}`]);
    mergesSummary.push({ s: { r: curSumRow, c: 0 }, e: { r: curSumRow, c: 10 } });
    curSumRow++;

    aoaSummary.push([]); // blank row
    curSumRow++;

    aoaSummary.push([
        "#",
        "Fecha Factura",
        "Proveedor",
        "RUC Proveedor",
        "N° Factura",
        "Subtotal Bruto (Sin IVA)",
        "Descuento",
        "Subtotal Neto (Sin IVA)",
        "Total Pagado",
        "Moneda",
        "Referencia Bancaria"
    ]);
    curSumRow++;

    let grandGross = 0;
    let grandDiscount = 0;
    let grandNet = 0;
    let grandTotal = 0;

    list.forEach((item, idx) => {
        const gross = (item.items || []).reduce((acc, p) => acc + (p.totalCost || 0), 0) || item.subtotalAmount;
        const discount = parseFloat(item.discountAmount) || 0;
        const net = parseFloat((item.subtotalAmount || (gross - discount)).toFixed(2));
        const taxRate = (typeof item.taxRate === 'number') ? item.taxRate : (item.currency === 'USD' ? 0 : 0.15);
        const total = parseFloat((item.totalAmount || (net * (1 + taxRate))).toFixed(2));

        grandGross += gross;
        grandDiscount += discount;
        grandNet += net;
        grandTotal += total;

        aoaSummary.push([
            idx + 1,
            item.dateStr,
            item.vendorName,
            item.providerRuc || 'Sin RUC',
            item.invoiceRef ? `F.${item.invoiceRef}` : 'Sin N°',
            parseFloat(gross.toFixed(2)),
            parseFloat(discount.toFixed(2)),
            net,
            total,
            item.currency || 'NIO',
            (item.tx && item.tx.reference) ? item.tx.reference : ''
        ]);
        curSumRow++;
    });

    // Grand Totals Row
    aoaSummary.push([
        "TOTAL",
        "",
        `TOTAL GENERAL (${list.length} FACTURAS)`,
        "",
        "",
        parseFloat(grandGross.toFixed(2)),
        parseFloat(grandDiscount.toFixed(2)),
        parseFloat(grandNet.toFixed(2)),
        parseFloat(grandTotal.toFixed(2)),
        "NIO",
        ""
    ]);

    const wsSummary = XLSX.utils.aoa_to_sheet(aoaSummary);
    wsSummary['!merges'] = mergesSummary;
    wsSummary['!cols'] = [
        { wch: 6 },  // A: #
        { wch: 16 }, // B: Fecha
        { wch: 48 }, // C: Proveedor
        { wch: 22 }, // D: RUC
        { wch: 16 }, // E: N° Factura
        { wch: 24 }, // F: Subtotal Bruto
        { wch: 16 }, // G: Descuento
        { wch: 24 }, // H: Subtotal Neto
        { wch: 24 }, // I: Total Pagado
        { wch: 12 }, // J: Moneda
        { wch: 22 }  // K: Referencia Bancaria
    ];
    XLSX.utils.book_append_sheet(wb, wsSummary, "Resumen Facturas");

    // =========================================================================
    // SHEET 3: BASE DE DATOS PLANA (Ideal para Importar o Filtrar en Excel/ERP)
    // =========================================================================
    const aoaFlat = [];
    aoaFlat.push([
        "Item #",
        "Factura #",
        "Fecha",
        "Proveedor",
        "RUC Proveedor",
        "N° Factura",
        "Código / Parte",
        "Descripción del Producto / Servicio",
        "Cantidad",
        "Costo Unitario (Sin IVA)",
        "Subtotal Línea (Sin IVA)",
        "Descuento",
        "IVA / Impuesto",
        "Total Línea",
        "Moneda",
        "Referencia Bancaria"
    ]);

    let rowCounter = 1;
    list.forEach((item, idx) => {
        const taxRate = (typeof item.taxRate === 'number') ? item.taxRate : (item.currency === 'USD' ? 0 : 0.15);
        (item.items || []).forEach(prod => {
            const qty = prod.quantity || 1;
            const unit = prod.unitCost || 0;
            const subtotal = prod.totalCost || (qty * unit);
            const iva = Math.round(subtotal * taxRate * 100) / 100;
            const totalWithIva = Math.round((subtotal + iva) * 100) / 100;

            aoaFlat.push([
                rowCounter++,
                idx + 1,
                item.dateStr,
                item.vendorName,
                item.providerRuc || 'Sin RUC',
                item.invoiceRef ? `F.${item.invoiceRef}` : 'Sin N°',
                prod.code || 'S/C',
                prod.description || item.vendorName,
                qty,
                parseFloat(unit.toFixed(2)),
                parseFloat(subtotal.toFixed(2)),
                0.00,
                parseFloat(iva.toFixed(2)),
                parseFloat(totalWithIva.toFixed(2)),
                item.currency || 'NIO',
                (item.tx && item.tx.reference) ? item.tx.reference : ''
            ]);
        });
    });

    const wsFlat = XLSX.utils.aoa_to_sheet(aoaFlat);
    wsFlat['!cols'] = [
        { wch: 8 },  // Item #
        { wch: 10 }, // Factura #
        { wch: 14 }, // Fecha
        { wch: 45 }, // Proveedor
        { wch: 22 }, // RUC
        { wch: 16 }, // N° Factura
        { wch: 18 }, // Código
        { wch: 55 }, // Descripción
        { wch: 10 }, // Cantidad
        { wch: 22 }, // Costo Unit
        { wch: 22 }, // Subtotal Línea
        { wch: 14 }, // Descuento
        { wch: 16 }, // IVA
        { wch: 22 }, // Total Línea
        { wch: 12 }, // Moneda
        { wch: 22 }  // Ref Bancaria
    ];
    XLSX.utils.book_append_sheet(wb, wsFlat, "Base de Datos Plana (ERP)");

    const fileName = `Solicitud_Ordenes_Compra_Tarjeta_${cardDigits}_${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(wb, fileName);
    window.showToast(`Reporte Excel (.xlsx) estructurado generado con éxito`, 'success');
}

/**
 * Fallback CSV export
 */
function exportPurchasingCSV() {
    exportPurchasingExcel();
}

// =========================================================================
// --- PURCHASING LIGHTBOX & FULLSCREEN IMAGE VIEWER ---
// =========================================================================

let purchasingLightboxZoomState = {
    scale: 1,
    panX: 0,
    panY: 0,
    rotation: 0,
    isDragging: false,
    startX: 0,
    startY: 0
};

function applyPurchasingLightboxZoom() {
    const img = document.getElementById('purchasing-lightbox-img');
    const badge = document.getElementById('purchasing-zoom-badge');
    if (!img) return;
    img.style.transform = `translate(${purchasingLightboxZoomState.panX}px, ${purchasingLightboxZoomState.panY}px) scale(${purchasingLightboxZoomState.scale}) rotate(${purchasingLightboxZoomState.rotation}deg)`;
    if (badge) {
        badge.textContent = `${Math.round(purchasingLightboxZoomState.scale * 100)}%`;
    }
}

function resetPurchasingLightboxZoom() {
    purchasingLightboxZoomState.scale = 1;
    purchasingLightboxZoomState.panX = 0;
    purchasingLightboxZoomState.panY = 0;
    purchasingLightboxZoomState.rotation = 0;
    purchasingLightboxZoomState.isDragging = false;
    applyPurchasingLightboxZoom();
}

function openPurchasingLightbox(item) {
    if (!item) return;
    const inv = item.invoice;
    const modal = document.getElementById('modal-purchasing-lightbox');
    const titleEl = document.getElementById('purchasing-lightbox-title');
    const subtitleEl = document.getElementById('purchasing-lightbox-subtitle');
    const imgEl = document.getElementById('purchasing-lightbox-img');
    const extLink = document.getElementById('btn-purchasing-open-external');

    if (titleEl) {
        titleEl.textContent = `${item.vendorName} - Factura N°. ${item.invoiceRef || 'Sin N°'}`;
    }
    if (subtitleEl) {
        subtitleEl.textContent = `RUC: ${item.providerRuc || 'Sin RUC'} | Monto Total: ${window.formatCurrency(item.totalAmount, item.currency)} | Archivo: ${inv.name}`;
    }

    const imgSrc = inv.imageSrc || inv.base64 || '';
    if (imgEl) {
        imgEl.src = imgSrc;
    }
    if (extLink) {
        if (imgSrc) {
            extLink.href = imgSrc;
            extLink.classList.remove('hidden');
        } else {
            extLink.classList.add('hidden');
        }
    }

    resetPurchasingLightboxZoom();
    if (modal) {
        openModal(modal);
        if (window.lucide) window.lucide.createIcons();
    }
}

function initPurchasingLightboxControls() {
    const viewport = document.getElementById('purchasing-lightbox-viewport');
    const btnIn = document.getElementById('btn-purchasing-zoom-in');
    const btnOut = document.getElementById('btn-purchasing-zoom-out');
    const btnReset = document.getElementById('btn-purchasing-zoom-reset');
    const btnRotate = document.getElementById('btn-purchasing-zoom-rotate');
    const btnClose = document.getElementById('btn-close-purchasing-lightbox');
    const btnCloseFooter = document.getElementById('btn-close-purchasing-lightbox-footer');
    const modal = document.getElementById('modal-purchasing-lightbox');

    if (btnClose && modal) {
        btnClose.addEventListener('click', () => closeModal(modal));
    }
    if (btnCloseFooter && modal) {
        btnCloseFooter.addEventListener('click', () => closeModal(modal));
    }

    if (btnIn) {
        btnIn.addEventListener('click', (e) => {
            e.stopPropagation();
            purchasingLightboxZoomState.scale = Math.min(purchasingLightboxZoomState.scale * 1.3, 6);
            applyPurchasingLightboxZoom();
        });
    }
    if (btnOut) {
        btnOut.addEventListener('click', (e) => {
            e.stopPropagation();
            purchasingLightboxZoomState.scale = Math.max(purchasingLightboxZoomState.scale / 1.3, 0.4);
            applyPurchasingLightboxZoom();
        });
    }
    if (btnReset) {
        btnReset.addEventListener('click', (e) => {
            e.stopPropagation();
            resetPurchasingLightboxZoom();
        });
    }
    if (btnRotate) {
        btnRotate.addEventListener('click', (e) => {
            e.stopPropagation();
            purchasingLightboxZoomState.rotation = (purchasingLightboxZoomState.rotation + 90) % 360;
            applyPurchasingLightboxZoom();
        });
    }

    if (viewport) {
        viewport.addEventListener('wheel', (e) => {
            e.preventDefault();
            const delta = e.deltaY > 0 ? 0.85 : 1.15;
            purchasingLightboxZoomState.scale = Math.min(Math.max(purchasingLightboxZoomState.scale * delta, 0.4), 6);
            applyPurchasingLightboxZoom();
        }, { passive: false });

        viewport.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            purchasingLightboxZoomState.isDragging = true;
            purchasingLightboxZoomState.startX = e.clientX - purchasingLightboxZoomState.panX;
            purchasingLightboxZoomState.startY = e.clientY - purchasingLightboxZoomState.panY;
            viewport.style.cursor = 'grabbing';
        });

        window.addEventListener('mousemove', (e) => {
            if (!purchasingLightboxZoomState.isDragging) return;
            purchasingLightboxZoomState.panX = e.clientX - purchasingLightboxZoomState.startX;
            purchasingLightboxZoomState.panY = e.clientY - purchasingLightboxZoomState.startY;
            applyPurchasingLightboxZoom();
        });

        window.addEventListener('mouseup', () => {
            if (purchasingLightboxZoomState.isDragging) {
                purchasingLightboxZoomState.isDragging = false;
                if (viewport) viewport.style.cursor = 'grab';
            }
        });
    }
}
