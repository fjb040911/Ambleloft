import { useEffect, useState } from 'react'
import { Blocks, BookOpen, ClipboardCheck, ExternalLink, UserRound } from 'lucide-react'
import { Info, LogIn, LogOut, CircleUserRound, Settings2 } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from './components/ui/popover'
import { t } from './i18n'
import { Button } from './components/ui/button'
import { SettingsCard } from './SettingsPrimitives'
import ManagementDialog from './ManagementDialog'

type AppRow = {
  denied?: string
  grantedFeatures?: string[]
  extraGranted: boolean
  extra?: { scope: string; permission: string }
  id: string
  name: string
  permission: string
  service: string
  scope: string
  instance: string
  installed: boolean
  since: number | null
  blocked: boolean
}
type Snapshot = {
  device?: {id:string|null;expires?:string}
  remote?: boolean
  local?: boolean
  org: string
  account: null | { label: string; email?: string; org: string }
  epoch: number
  sequence: number
  busy: boolean
  users: { id: string; label: string }[]
  apps: AppRow[]
}
type Change = { pairCode?:string; epoch: number; sequence: number; member?: string; id?: string }
type Mutation = (input: Change) => Promise<{ ok: true; value: Snapshot } | { ok: false; reason: string }>
export interface EnterpriseBridge {
  snapshot(): Promise<Snapshot | null>
  onChanged(listener: () => void): () => void
  login: Mutation
  cancelLogin(): Promise<void>
  logout: Mutation
  revoke: Mutation
}
export function useEnterprise() {
  const [state, set] = useState<Snapshot | null>(null)
  useEffect(() => {
    const api = window.desktop?.enterprise
    if (!api) return
    let disposed = false
    const refresh = () =>
      void api
        .snapshot()
        .then((n) => {
          if (!disposed && n) set((old) => (old && old.sequence > n.sequence ? old : n))
        })
        .catch(() => {
          if (!disposed) set(null)
        })
    const off = api.onChanged(refresh)
    const packages = window.desktop?.extensions?.onChanged?.(refresh)
    refresh()
    return () => {
      disposed = true
      off()
      packages?.()
    }
  }, [])
  return state
}
function restriction(a: AppRow) {
  return a.denied === 'ASSIGNMENT_MISSING'
    ? '未分配服务'
    : a.denied === 'SERVICE_PAUSED'
      ? '服务已暂停'
      : a.denied === 'UNAVAILABLE'
        ? '站点不可用'
        : a.denied === 'PENDING_REVOKE'
          ? '撤销待同步'
          : a.denied
            ? '扩展未准入'
            : ''
}
function Badge({ app }: { app: AppRow }) {
  const library = app.id === 'demo.library'
  const Icon = library ? BookOpen : app.id === 'demo.review' ? ClipboardCheck : Blocks
  return (
    <span
      className={
        'grid size-10 shrink-0 place-items-center rounded-xl ' +
        (library
          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          : 'bg-violet-500/10 text-violet-700 dark:text-violet-300')
      }
    >
      <Icon size={19} />
    </span>
  )
}
export function EnterpriseShortcuts({ open }: { open: (id: string) => void }) {
  const s = useEnterprise()
  if (s?.local || !s?.apps.some(a=>a.installed)) return null
  return (
    <section aria-label="企业扩展" className="mt-7 w-full text-sm">
      <h2 className="mb-2 pl-2 text-xs font-medium text-muted-foreground">业务扩展</h2>
      <div className="flex flex-wrap gap-2">
        {s.apps.filter(a=>a.installed).map((a) => (
          <button
            key={a.id}
            disabled={!a.installed || s.busy}
            onClick={() => open(a.id)}
            className="flex min-w-48 flex-1 items-center gap-3 rounded-xl p-2 text-left hover:bg-muted"
          >
            <Badge app={a} />
            <span className="font-medium">
              {a.name}
              <small className="mt-1 block font-normal text-muted-foreground">
                {!a.installed
                  ? '未启用'
                  : a.blocked
                    ? '已阻断'
                    : !s.account
                      ? a.service
                      : a.denied
                        ? restriction(a)
                        : a.since
                          ? a.grantedFeatures?.length
                            ? '已授权 · 按需访问'
                            : '已授权 · 只读'
                          : '未授权'}
              </small>
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}
type Action = { kind: 'login' | 'logout' | 'revoke'; id?: string; version: Change }
type MenuProps = { manage: () => void; about: () => void }

export function AccountMenu(props: MenuProps) {
  const s = useEnterprise()
  if (!s) return <Button size="icon" variant="ghost" aria-label={t('关于 Ambleloft')} onClick={props.about}><Info /></Button>
  return <AccountActions s={s} menu={props} />
}

function AccountPopover({s, menu, begin}: {s: Snapshot; menu: MenuProps; begin: (kind: Action['kind']) => void}) {
  const [open, setOpen] = useState(false)
  const user = s.account
  const title = user ? user.label + ' · 账号与帮助' : '账号与帮助'
  useEffect(() => {
    if (!open) return
    const key='account-'+crypto.randomUUID()
    window.desktop?.extensionPage?.overlay({key,enabled:true})
    return () => { window.desktop?.extensionPage?.overlay({key,enabled:false}) }
  },[open])
  function select(action:()=>void) {setOpen(false);action()}
  const row = 'w-full justify-start gap-2.5 text-sm font-normal active:scale-[0.98]'
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger render={<Button size="icon" variant="ghost" className="size-10 rounded-(--radius-activity) text-muted-foreground"/>}
      aria-label={user?.label || title} title={title} data-account-menu="">
      {user ? <span className="grid size-6 place-items-center rounded-full bg-foreground text-xs font-semibold text-background">{Array.from(user.label)[0]?.toUpperCase()}</span>
        : <CircleUserRound className="size-5" />}
    </PopoverTrigger>
    <PopoverContent side="right" align="end" sideOffset={8} className={`max-w-[85vw] gap-1 p-1.5 motion-reduce:animate-none ${user ? 'w-64' : 'w-48'}`} aria-label="账号与帮助">
      {user ? <>
        <div className="px-2.5 pt-2 pb-1.5">
          <div className="truncate text-sm font-medium">{user.label}</div>
          <div className="mt-1 break-all text-xs leading-5 text-muted-foreground">{user.email || user.org}</div>
        </div>
        <Button size="sm" variant="ghost" className={row} onClick={()=>select(menu.manage)}><Settings2/>账号与扩展授权</Button>
        <Button size="sm" variant="ghost" className={row} disabled={s.busy} onClick={()=>select(()=>begin('logout'))}><LogOut/>退出登录</Button>
      </> : <Button size="sm" variant="ghost" className={row} disabled={s.busy} onClick={()=>select(()=>begin('login'))}><LogIn/>登录 Ambleloft</Button>}
      {user && <div className="mx-2 my-0.5 h-px bg-border"/>}
      <Button size="sm" variant="ghost" className={row} onClick={()=>select(menu.about)}><Info/>{t('关于 Ambleloft')}</Button>
    </PopoverContent>
  </Popover>
}

function AccountActions({ s, revoke, menu }: { s: Snapshot; revoke?: string; menu?: MenuProps }) {
  const [action, set] = useState<Action | null>(null)
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const [pairCode, pair] = useState('')
  const enroll = s.device && !s.device.id
  const begin = (kind: Action['kind']) => {
    report('')
    pair('')
    set({ kind, id: revoke, version: { epoch: s.epoch, sequence: s.sequence } })
  }
  const execute = async (member?: string) => {
    if (!action || busy) return
    report('')
    wait(true)
    try {
      const result = await window.desktop!.enterprise![action.kind]({
        ...action.version,
        ...(action.kind==='login' && enroll ? {pairCode:pairCode.trim()} : {}),
        ...(member ? { member } : {}),
        ...(action.id ? { id: action.id } : {}),
      })
      if (result.ok || result.reason === 'CANCELLED') set(null)
      else
        report(
          result.reason === 'STALE_CONTEXT'
            ? '账号或授权已变化，请关闭后重新确认。'
            : result.reason === 'PAIRING_INVALID' ? '配对码无效或已过期，请重新获取配对码。'
            : result.reason === 'DEVICE_OWNER' ? '请使用管理员分配给这台设备的账号登录。'
            : result.reason === 'DEVICE_REVOKED' ? '设备已失效，请重新配对。'
            : result.reason === 'STORAGE_UNAVAILABLE' ? '无法安全保存设备密钥，请检查系统钥匙串。'
            : result.reason === 'SERVICE_MISMATCH' ? '站点尚未批准此扩展版本，请联系管理员。'
            : result.reason === 'SITE_UNCONFIGURED' ? '未配置本机身份服务，请联系管理员完成站点初始化。'
            : result.reason === 'LOGOUT_UNCONFIRMED' ? '本机已退出，暂时无法确认服务端会话是否结束。请联系管理员核对会话。'
            : action.kind === 'login' ? '未完成登录。请检查本机身份服务，再重新打开登录窗口。'
            : '操作未完成，请重新检查授权状态。',
        )
    } catch {
      report('身份服务暂时不可用。')
    } finally {
      wait(false)
    }
  }
  const target = s.apps.find((a) => a.id === action?.id)
  return (
    <>
      {menu ? <AccountPopover s={s} menu={menu} begin={begin}/> : revoke ? (
        <Button variant="outline" size="sm" disabled={s.busy} onClick={() => begin('revoke')}>
          {revoke === '*' ? '撤销全部授权' : '撤销'}
        </Button>
      ) : s.account ? (
        <>
          <Button variant="outline" size="sm" disabled={s.busy} onClick={() => begin('login')}>
            切换账号
          </Button>
          <Button size="sm" variant="outline" disabled={s.busy} onClick={() => begin('logout')}>
            退出登录
          </Button>
        </>
      ) : (
        <Button size="sm" disabled={s.busy} onClick={() => begin('login')}>
          <UserRound />
          登录 Ambleloft
        </Button>
      )}
      {action && (
        <ManagementDialog
          focusTitle={action.kind === 'login'}
          className={action.kind === 'login' ? 'sm:max-w-[420px] p-6 gap-5' : ''}
          title={
            action.kind === 'login'
              ? <span className="flex items-center gap-3">
                  <img src="./brand/icon-128.png" alt="" className="size-10 shrink-0"/>
                  <span className="grid min-w-0 gap-1">
                    <span className="text-lg leading-6">登录 Ambleloft</span>
                    <span className="text-xs font-normal leading-4 text-muted-foreground [overflow-wrap:anywhere]">
                      {s.org}{!s.remote && ' · 本机模拟 SSO'}
                    </span>
                  </span>
                </span>
              : action.kind === 'logout'
                ? '退出登录'
                : '撤销扩展授权'
          }
          close={() => set(null)}
          busy={busy}
        >
          <div className="space-y-4 text-sm">
            {action.kind === 'login' ? (
              <>
                {s.account && <p>切换账号将结束当前会话。</p>}
                {s.remote ? (
                  <div className="space-y-1.5">
                    <p>在浏览器中用邮箱和密码登录，完成后返回此处。</p>
                    <p className="text-xs leading-5 text-muted-foreground">首次登录前，请通过管理员发来的邀请链接激活账号。</p>
                  </div>
                ) : <p>选择演示身份。登录后，各扩展仍需分别获得你的授权。</p>}
                <div className="grid gap-3">
                  {enroll && <label className="grid gap-2">设备配对码
                    <input type="password" autoComplete="off" maxLength={64} placeholder="输入试用门户或管理员提供的配对码" disabled={busy} value={pairCode} onChange={e=>pair(e.target.value)} className="rounded-md border bg-transparent px-3 py-2"/>
                  </label>}
                  {s.device?.id && <p className="text-xs text-muted-foreground">设备 {s.device.id.slice(0,13)} · 证书有效至 {new Date(s.device.expires!).toLocaleDateString()}</p>}
                  {s.remote && (
                    <div className="mt-1 flex flex-wrap items-center justify-end gap-3">
                      {busy ? (
                        <>
                          <span role="status" className="text-muted-foreground">等待浏览器登录…</span>
                          <Button variant="outline" onClick={() => void window.desktop!.enterprise!.cancelLogin()}>
                            取消登录
                          </Button>
                        </>
                      ) : (
                        <Button disabled={!!enroll && !pairCode.trim()} onClick={() => void execute()}>
                          在浏览器中登录<ExternalLink data-icon="inline-end" aria-hidden="true"/>
                        </Button>
                      )}
                    </div>
                  )}
                  {s.users.map((u) => (
                    <Button
                      variant="outline"
                      key={u.id}
                      disabled={busy || u.label === s.account?.label}
                      onClick={() => void execute(u.id)}
                    >
                      使用{u.label}登录
                    </Button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <p>
                  {s.account?.label} ·{' '}
                  {action.kind === 'logout'
                    ? '退出后将结束当前桌面会话，保留本地数据和扩展配置。'
                    : action.id === '*'
                      ? '所有已授权扩展都将失去访问权限。你将保持登录。'
                      : '撤销「' + target?.name + '」的授权后需重新申请。其他扩展保持可用。'}
                </p>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" disabled={busy} onClick={() => set(null)}>
                    取消
                  </Button>
                  <Button disabled={busy} onClick={() => void execute()}>
                    {action.kind === 'logout' ? '确认退出' : '确认撤销'}
                  </Button>
                </div>
              </>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
        </ManagementDialog>
      )}
    </>
  )
}
export function EnterpriseSettings({ state: s }: { state: Snapshot }) {
  const [all, choose] = useState(false)
  const grants = s.apps.filter((a) => a.since)
  return (
    <>
      <div className="section-heading">
        <h1>账号</h1>
      </div>
      <p className="page-description">Agent 无需登录。只有需要身份验证的业务扩展才会申请授权。</p>
      <SettingsCard title="Ambleloft 账号">
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-auto min-w-0 break-all text-sm font-medium">
            {s.account?.label || '尚未登录'}
            <p className="mt-1 text-xs font-normal text-muted-foreground">
              {s.account?.email && s.account.email + ' · '}{s.org} · {s.remote ? '身份服务' : '本机模拟 SSO'}
            </p>
          </div>
          <AccountActions s={s} />
        </div>
      </SettingsCard>
      {s.apps.length > 0 && <SettingsCard title="扩展授权">
        {!s.account ? (
          <p className="text-sm text-muted-foreground">登录后可查看授权，未登录仍可使用本地功能。</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant={all ? 'ghost' : 'secondary'} size="sm" onClick={() => choose(false)}>
                已授权 {grants.length}
              </Button>
              <Button variant={all ? 'secondary' : 'ghost'} size="sm" onClick={() => choose(true)}>
                全部扩展 {s.apps.length}
              </Button>
              <span className="flex-1" />
              {grants.length > 0 && <AccountActions s={s} revoke="*" />}
            </div>
            {!all && !grants.length && (
              <div className="py-6 text-center text-sm text-muted-foreground">
                还没有授权任何扩展。打开业务扩展时可分别申请。
              </div>
            )}
            {(all ? s.apps : grants).map((a) => (
              <div
                className="flex flex-wrap items-center gap-3 border-t border-border pt-4 text-sm"
                key={a.id}
                data-enterprise={a.id}
              >
                <Badge app={a} />
                <div className="mr-auto">
                  <b>{a.name}</b>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {a.service} ·{' '}
                    {a.blocked
                      ? '本机已阻断，请重试撤销'
                      : a.denied
                        ? restriction(a)
                        : a.since
                          ? a.permission
                          : '未授权'}
                    {!a.blocked && a.grantedFeatures?.map((f) => '、' + f)}
                    {a.extraGranted && !a.blocked && '、' + a.extra?.permission}
                  </p>
                  {a.since && (
                    <details className="mt-1 text-xs text-muted-foreground">
                      <summary className="cursor-pointer">授权详情</summary>
                      <p className="mt-2">
                        {a.instance} · {a.scope}
                      </p>
                      {a.extraGranted && (
                        <p>
                          {a.extra?.permission} · {a.extra?.scope}
                        </p>
                      )}
                      <p>确认时间　{new Date(a.since).toLocaleString('zh-CN')}</p>
                    </details>
                  )}
                </div>
                {a.since ? (
                  <AccountActions s={s} revoke={a.id} />
                ) : (
                  <Button
                    size="sm"
                    disabled={!a.installed}
                    variant="outline"
                    onClick={() => window.dispatchEvent(new CustomEvent('extensions:open', { detail: a.id }))}
                  >
                    {a.installed ? '打开扩展' : '未启用'}
                  </Button>
                )}
              </div>
            ))}
          </>
        )}
      </SettingsCard>}
    </>
  )
}

// Guard only site-bound business pages. The Agent and direct extensions stay mounted independently.
export function ServiceAccess({id,children}:{id:string|null;children:React.ReactNode}) {
  const state=useEnterprise()
  const app=state?.apps.find(a=>a.id===id && a.installed)
  if (!state?.local || !app || (state.account && !app.denied)) return <>{children}</>
  const denied=state.account && app.denied
  const message=denied==='ASSIGNMENT_MISSING' ? '请联系管理员分配该服务。授权生效后，工作台会自动打开。'
    : denied==='UNAVAILABLE' ? '暂时无法核对访问权限。连接恢复后会自动重试。'
    : denied ? '请联系管理员核对服务状态和扩展准入。'
    : '登录后，可单独授权这个扩展访问分配给你的工程和资源。你也可以继续使用 Agent。'
  return <section className="flex h-full w-full items-center justify-center p-6" aria-label={app.name}>
    <div className="flex max-w-sm flex-col items-start gap-3">
      <span className="inline-flex items-center gap-2 text-sm text-muted-foreground"><Blocks size={16}/>{app.name}</span>
      <h2 className="text-xl font-semibold">{denied ? restriction(app) : '登录后使用此扩展'}</h2>
      <p role="status" className="text-sm leading-6 text-muted-foreground">{message}</p>
      {!state.account && <AccountActions s={state}/>}
    </div>
  </section>
}
