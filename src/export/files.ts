import { todayIso } from '../domain/clock';
import { buildBackupZip, collectBackupData } from './backup';
import { backupFileName, XLSX_MIME, xlsxFileName, ZIP_MIME } from './share';
import type { XlsxLabels } from './xlsx';

export type ExportChoice = 'excel' | 'backup' | 'both';

export interface ExportBundle {
  files: File[];
  includesBackup: boolean;
}

/** Prepara os ficheiros antes do toque em "Partilhar" (a partilha precisa de ser imediata). */
export async function prepareExport(choice: ExportChoice, labels: XlsxLabels): Promise<ExportBundle> {
  const data = await collectBackupData();
  const day = todayIso();
  const files: File[] = [];
  if (choice === 'excel' || choice === 'both') {
    const { buildXlsx } = await import('./xlsx'); // carregado só quando é preciso
    const bytes = await buildXlsx({ transactions: data.transactions, categories: data.categories, accounts: data.accounts, labels });
    files.push(new File([bytes as BlobPart], xlsxFileName(day), { type: XLSX_MIME }));
  }
  if (choice === 'backup' || choice === 'both') {
    const { bytes } = await buildBackupZip(data);
    files.push(new File([bytes as BlobPart], backupFileName(day), { type: ZIP_MIME }));
  }
  return { files, includesBackup: choice !== 'excel' };
}

/** Só o backup, para descarregar antes de substituir os dados. */
export async function prepareBackupFile(): Promise<File> {
  const { bytes } = await buildBackupZip(await collectBackupData());
  return new File([bytes as BlobPart], backupFileName(todayIso()), { type: ZIP_MIME });
}
