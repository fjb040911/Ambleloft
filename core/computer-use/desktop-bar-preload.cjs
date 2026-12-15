'use strict';
const {ipcRenderer}=require('electron');
window.addEventListener('DOMContentLoaded',()=>{
  const buttons=document.querySelectorAll('button');
  let paused=false;
  buttons[0].onclick=()=>ipcRenderer.send('desktop-control',paused?'resume':'pause');
  buttons[1].onclick=()=>ipcRenderer.send('desktop-control','stop');
  ipcRenderer.on('desktop-phase',(_,name,label,held,hotkey)=>{
    paused=held;
    buttons[1].title=hotkey?'停止所有桌面任务 · '+hotkey:'停止当前桌面任务';
    document.querySelector('b').textContent=paused?'Ambleloft 已暂停':'Ambleloft 正在操控电脑';
    document.querySelector('span').textContent=name+' · '+label;
    buttons[0].textContent=paused?'继续':'暂停';
    document.querySelector('i').style.background=paused?'#ffcc66':'#64dfb4';
  });
});
