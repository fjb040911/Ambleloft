const get=id=>document.getElementById(id);
get('continue').onclick=()=>window.upgrade.choose('continue');
get('exit').onclick=()=>window.upgrade.choose('exit');
window.upgrade.onChange(({phase,detail,title,mode,records,total})=>{
  get('title').textContent=title;
  get('phase').textContent=phase;
  get('detail').textContent=detail;
  document.querySelector('footer').hidden=mode==='working';
  get('continue').hidden=mode==='working';
  get('exit').hidden=mode!=='start';
  get('continue').textContent=mode==='done'?'继续':'备份并升级';
  const progress=document.querySelector('progress');
  progress.hidden=mode!=='working';
  if(total){progress.max=total;progress.value=records;}else progress.removeAttribute('value');
});
