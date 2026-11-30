// The renderer translates displayed paths. The host authorizes each operation.
export function chatFilePath(root:string, path:string, platform:string, remote=false) {
 const windows=platform==='win32'&&!remote;
 const normalize=(value:string)=>windows?value.replace(/\\/g,'/'):value;
 const canonical=(value:string)=>platform==='darwin'&&!remote?value.replace(/^\/private\/var(?=\/|$)/,'/var'):value;
 const base=normalize(root).replace(/\/+$/,'');
 const value=normalize(path);
 const absolute=/^(?:\/|[A-Za-z]:\/)/.test(value);
 const prefix=canonical(base)+'/';
 const compare=(value:string)=>windows?value.toLowerCase():value;
 const name=canonical(value);
 const relative=absolute?(compare(name).startsWith(compare(prefix))?name.slice(prefix.length):null):value.replace(/^\.\//,'');
 const full=absolute?value:(base+'/'+value).replace(/\/\.\//g,'/');
 return {relative:relative&&!relative.split('/').includes('..')?relative:null,full:windows?full.replace(/\//g,'\\'):full};
}

export function chatLinkPath(href:string) {
 if(!href||href.startsWith('#')||href.startsWith('//'))return null;
 try{href=decodeURIComponent(href.split('#')[0]);}catch{return null;}
 if(/^file:\/\/\//i.test(href))href=href.slice(7).replace(/^\/(?=[a-z]:[\\/])/i,'');
 if(/^[a-z][\w+.-]*:/i.test(href)&&!/^\w:[\\/]/.test(href))return null;
 return href.replace(/:\d+(?::\d+)?$/,'')||null;
}
