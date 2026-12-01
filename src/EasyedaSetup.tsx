import {useEffect, useRef, useState} from 'react';
import {Button} from './components/ui/button';
import {Alert, AlertDescription} from './components/ui/alert';
import {useLanguage} from './i18n';
import type {EasyedaStatus, EasyedaWindow} from './types';

const windowKey = (w:EasyedaWindow) => w.port + '/' + w.windowId;

export default function EasyedaSetup({generation}:{generation:number}) {
  const en = useLanguage() === 'en';
  const copy = (zh:string, english:string) => en ? english : zh;
  const [state, setState] = useState<EasyedaStatus>();
  const [selected, setSelected] = useState('');
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = useRef(0);
  const target = state?.windows.find(w => windowKey(w) === selected);
  async function run(action:'status'|'connect'|'verify') {
    const sequence = ++current.current;
    setBusy(true); setError(''); setVerified(false);
    try {
      const invoke = window.desktop?.extensions?.easyeda;
      if (!invoke) throw Error('HOST_RESTART');
      if (action === 'verify') {
        if (!target) return;
        await invoke({action,generation,port:target.port,windowId:target.windowId});
        if (current.current === sequence) setVerified(true);
      } else {
        const next = await invoke({action,generation});
        if (current.current !== sequence) return;
        setState(next);
        setSelected(prior => next.windows.some(w => windowKey(w) === prior) ? prior :
          next.windows.length === 1 ? windowKey(next.windows[0]) : '');
      }
    } catch (problem) {
      if (current.current === sequence) setError(String(problem));
    } finally {
      if (current.current === sequence) setBusy(false);
    }
  }
  useEffect(() => {
    void run('status');
    return () => {current.current++;};
  }, [generation]);
  // While the user is in the editor, wait for the initial handshake without clearing their selection.
  useEffect(() => {
    if (!state?.running || state.windows.length || busy || error) return;
    const timer = setTimeout(() => {void run('status');}, 3500);
    return () => clearTimeout(timer);
  }, [state,busy,error]);

  const problem = error.includes('SELECT_DESIGN') || error.includes('NO_DOCUMENT')
    ? copy('请在所选窗口打开原理图或 PCB，再次读取。','Open a schematic sheet or PCB in the selected editor window and try again.')
    : error.includes('WINDOW_GONE') ? copy('窗口已断开，请刷新窗口列表。','The window disconnected. Refresh the window list.')
    : error.includes('INTEGRITY') ? copy('桥接程序未通过文件校验，请重试下载。','The bridge download failed verification. Retry the download.')
    : error.includes('UNSUPPORTED_PLATFORM') ? copy('此平台暂无自动安装包，可连接已在本机运行的 easyeda-agent。','No automatic installation is available for this platform. Connect a running local easyeda-agent.')
    : error.includes('BRIDGE_START_FAILED') ? copy('本机桥接未能启动，请检查端口 60832 是否被其他程序占用，再重试。','The bridge could not start. Check whether another process occupies port 60832 and retry.')
    : error.includes('HOST_RESTART') ? copy('请重新启动新版 Ambleloft 以使用连接设置。','Restart the updated Ambleloft to load connection setup.')
    : copy('连接检查失败。请检查网络或编辑器，再重试。','Connection check failed. Check your network or editor and retry.');

  return <section className="space-y-5" aria-label={copy('连接设置','Connection setup')}>
    <div className="space-y-2"><h2>{copy('连接嘉立创 EDA','Connect EasyEDA Pro')}</h2>
      <p>{copy('在嘉立创的「高级 → 扩展管理器」中搜索并安装 EDA Agent Connector（zhoushoujian）。在其「配置」中开启「允许外部交互」，然后打开原理图或 PCB。','In EasyEDA Pro, open Advanced → Extension Manager and install EDA Agent Connector by zhoushoujian. In its configuration, enable external interaction, then open a schematic sheet or PCB.')}</p>
    </div>
    <div className="space-y-2">
      <p role="status">{!state ? (error ? '' : copy('正在检查本机服务…','Checking for a local bridge…')) : state.running
        ? state.windows.length ? copy('本机桥接已就绪。请选择要读取的窗口。','Local bridge ready. Choose an editor window to read.')
          : copy('本机桥接已就绪，等待编辑器连接。','Local bridge ready. Waiting for the editor to connect.')
        : copy('首次连接会下载并校验适用于本机的桥接程序。','The first connection downloads and verifies the bridge for this computer.')}</p>
      <Button variant="outline" disabled={busy} onClick={() => void run(state?.running ? 'status' : 'connect')}>
        {busy ? copy('处理中…','Working…') : state?.running ? copy('刷新窗口','Refresh windows') : copy('连接本机服务','Connect local bridge')}
      </Button>
    </div>
    {!!state?.windows.length && <div className="flex flex-wrap items-end gap-3">
      <label className="grid gap-1">{copy('编辑器窗口','Editor window')}
        <select className="rounded-md border bg-background px-3 py-2" value={selected} disabled={busy} onChange={e => {setSelected(e.target.value);setVerified(false);setError('');}}>
          <option value="">{copy('选择窗口','Choose a window')}</option>
          {state.windows.map(w => <option key={windowKey(w)} value={windowKey(w)}>{w.project || w.windowId} · {w.type || copy('未打开文档','No document')} · {w.windowId.slice(0,8)}</option>)}
        </select>
      </label>
      <Button disabled={!target || busy} onClick={() => void run('verify')}>{copy('检查当前文档','Check active document')}</Button>
    </div>}
    {verified && <p role="status">{copy('已连接当前文档。现在可以在聊天中选择这个窗口。','Document connected. You can now select this window in chat.')}</p>}
    {error && <Alert variant="destructive"><AlertDescription>{problem}</AlertDescription></Alert>}
  </section>;
}
