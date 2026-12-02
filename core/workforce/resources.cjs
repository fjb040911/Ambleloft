const path=require('node:path');
function overlap(a,b){
  if(a.namespace!==b.namespace)return false;
  const paths=a.namespace==='local'?path:path.posix;
  const inside=(root,file)=>{
    const relative=paths.relative(root,file);
    return relative!=='..'&&!relative.startsWith('..'+paths.sep)&&!paths.isAbsolute(relative);
  };
  return inside(a.path,b.path)||inside(b.path,a.path);
}
module.exports={overlap};
