import {useEffect, useState} from 'react';
import {RotateCcw, Store} from 'lucide-react';
import {Button} from './components/ui/button';
import {Input} from './components/ui/input';
import {t} from './i18n';
import type {StoreAddress} from './types';

export default function StoreAddressSettings() {
  const api = window.desktop?.store;
  const [saved, setSaved] = useState<StoreAddress>();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!api?.getAddress) return;
    let live = true;
    api.getAddress().then(value => {
      if (live) { setSaved(value); setDraft(value.address ?? ''); }
    }).catch(() => { if (live) setError('无法读取 Store 设置'); });
    return () => { live = false; };
  }, [api]);
  if (!api?.getAddress) return null;
  async function save(input: string | null) {
    if (!api || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const value = await api.setAddress(input);
      setSaved(value); setDraft(value.address ?? '');
      setNotice(value.address ? '已保存，下次访问 Store 时生效。' : '已还原官方 Store。');
    } catch (e) {
      setError(String(e).includes('STORE_INVALID_ADDRESS') ? '请输入有效的 HTTPS 目录地址，不含账号、参数或片段。' : '未能保存 Store 地址，请重试。');
    } finally { setBusy(false); }
  }
  return <section className="settings-group mt-5" aria-label={t('Store 地址')}>
    <h2><Store size={18}/>{t('Store 地址')}</h2>
    {saved?.managed ? <p>{t('Store 地址由管理员配置。')}</p> : saved &&
      <form className="flex flex-col gap-3" onSubmit={e => {e.preventDefault(); if (draft.trim()) void save(draft);}}>
        <label className="text-sm" htmlFor="store-address">{t(saved.address ? '当前使用自定义 Store' : '当前使用官方 Store')}</label>
        <Input id="store-address" aria-label={t('自定义 Store 地址')} placeholder="https://store.example.com/store/" value={draft}
          disabled={busy} spellCheck={false} autoComplete="off" maxLength={2000} aria-invalid={!!error}
          onChange={e => {setDraft(e.target.value); setError(''); setNotice('');}}/>
        <div className="flex flex-wrap items-center gap-2">
          <small className="mr-auto text-muted-foreground">{t('仅使用可信的 Store 镜像。目录和更新仍需通过签名验证。')}</small>
          <Button type="button" size="sm" variant="ghost" disabled={busy || (!saved.address && !draft)} onClick={() => void save(null)}>
            <RotateCcw size={14}/>{t('还原默认地址')}
          </Button>
          <Button type="submit" size="sm" disabled={busy || !draft.trim() || draft.trim() === saved.address}>{t('保存地址')}</Button>
        </div>
      </form>}
    {error && <p role="alert" className="text-sm text-destructive">{t(error)}</p>}
    {notice && <p role="status" className="text-sm text-muted-foreground">{t(notice)}</p>}
  </section>;
}
