const get=id=>document.getElementById(id);
window.upgrade.onChange(({version,phase,detail,records,total})=>{
  get('version').textContent=version;
  get('phase').textContent=phase;
  get('detail').textContent=detail;
  const progress=document.querySelector('progress');
  if(total){progress.max=total;progress.value=records;}else progress.removeAttribute('value');
});
