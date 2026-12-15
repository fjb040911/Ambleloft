import {AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle} from './components/ui/alert-dialog';
import {t, useLanguage} from './i18n';
import {storeErrorText} from './store-error-text';
import type {StoreListing} from './types';

export type StoreInstallFailure = {item: StoreListing; error: unknown};

export default function StoreInstallErrorDialog({failure, onClose}: {failure: StoreInstallFailure; onClose(): void}) {
 const language = useLanguage();
 const {item, error} = failure;
 const message = error instanceof Error ? error.message : String(error);
 const minimum = item.release.hostRequirements?.minVersion;
 const reason = minimum && message.includes('STORE_HOST_VERSION_UNSUPPORTED')
  ? t('请将 Ambleloft 更新至 {version} 或更高版本后重试。').replace('{version}', minimum)
  : storeErrorText(error);
 return <AlertDialog open onOpenChange={open => {if (!open) onClose();}}>
  <AlertDialogContent>
   <AlertDialogHeader>
    <AlertDialogTitle>{t('安装失败')} · {item.title[language === 'en' ? 'en' : 'zh']}</AlertDialogTitle>
    <AlertDialogDescription>{reason}</AlertDialogDescription>
   </AlertDialogHeader>
   <AlertDialogFooter><AlertDialogCancel>{t('关闭')}</AlertDialogCancel></AlertDialogFooter>
  </AlertDialogContent>
 </AlertDialog>;
}
