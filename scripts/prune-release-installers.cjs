const INSTALLER = /\.(dmg|exe|zip|deb|appimage)$/i;
function retentionPlan(releases) {
  const published = releases.filter(r => !r.draft && r.published_at);
  const stable = published.filter(r => !r.prerelease).sort((a,b) => Date.parse(b.published_at)-Date.parse(a.published_at) || b.id-a.id);
  const keep = stable.slice(0,5);
  const protectedIds = new Set(keep.map(r=>r.id));
  const candidates = published.filter(r=>!protectedIds.has(r.id) && !r.immutable)
    .flatMap(r=>r.assets.filter(a=>INSTALLER.test(a.name)).map(a=>({release:r.tag_name,id:a.id,name:a.name,size:a.size})));
  return {keep:keep.map(r=>r.tag_name),candidates};
}
async function main() {
  const repo=process.env.GITHUB_REPOSITORY;
  const token=process.env.GH_TOKEN;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo||'') || !token) throw Error('Missing repository or GitHub token');
  const base=`https://api.github.com/repos/${repo}`;
  async function request(path,method='GET') {
    const res=await fetch(base+path,{method,headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!res.ok)throw Error(`${method} ${path}: HTTP ${res.status}`);
    return method==='GET'?res.json():undefined;
  }
  const releases=[];
  for(let page=1;;page++){
    const batch=await request(`/releases?per_page=100&page=${page}`);
    if(!Array.isArray(batch))throw Error('Invalid release inventory');
    releases.push(...batch);if(batch.length<100)break;
  }
  const {keep,candidates}=retentionPlan(releases);
  console.log('Keep:',keep.join(', '));
  console.log(`${candidates.length} old installers (${(candidates.reduce((s,a)=>s+a.size,0)/1024**3).toFixed(2)} GiB)`);
  const dryRun=process.argv.includes('--dry-run');
  for(const asset of candidates){
    console.log(`${dryRun?'Would delete':'Delete'} ${asset.release}/${asset.name}`);
    if(!dryRun)await request(`/releases/assets/${asset.id}`,'DELETE');
  }
}
module.exports={retentionPlan};
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
