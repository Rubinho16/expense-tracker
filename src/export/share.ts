/**
 * Partilha de ficheiros: Web Share API com ficheiros (abre o menu do sistema, p. ex. Google Drive)
 * e, se o browser não suportar, descarrega-os. Sem Google Drive API e sem OAuth.
 */

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const ZIP_MIME = 'application/zip';

export const pad2 = (n: number) => String(n).padStart(2, '0');

export const xlsxFileName = (isoDate: string) => `expense-tracker-${isoDate}.xlsx`;
export const backupFileName = (isoDate: string) => `expense-tracker-backup-${isoDate}.zip`;

export function canShareFiles(files: File[]): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files });
}

export type ShareOutcome = 'shared' | 'cancelled' | 'downloaded';

/**
 * IMPORTANTE: tem de ser chamada diretamente a partir do toque no botão (sem `await` antes), porque o
 * Safari só deixa abrir o menu de partilha com um gesto do utilizador acabado de acontecer.
 * Por isso os ficheiros já têm de estar preparados.
 */
export function shareOrDownload(files: File[], title: string): Promise<ShareOutcome> {
  if (!canShareFiles(files)) {
    downloadFiles(files);
    return Promise.resolve('downloaded');
  }
  return navigator
    .share({ files, title })
    .then((): ShareOutcome => 'shared')
    .catch((e: unknown): ShareOutcome => {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled'; // o utilizador fechou o menu
      downloadFiles(files); // partilha recusada pelo sistema: descarrega
      return 'downloaded';
    });
}

export function downloadFiles(files: File[]): void {
  files.forEach((file, i) => {
    // Alguns browsers bloqueiam vários descarregamentos seguidos: espaçar um pouco.
    setTimeout(() => {
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }, i * 400);
  });
}
