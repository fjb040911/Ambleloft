'use strict'
const {generateKeyPairSync,X509Certificate,createPrivateKey,randomBytes,sign,verify}=require('node:crypto')
const fs=require('node:fs'),path=require('node:path')
const {setTimeout:delay}=require('node:timers/promises')
exports.createTrialDevice=({root,bootstrap:b,encryption,pins,request,openBrowser})=>{
  const file=path.join(root,'host-device.v2')
  const read=suffix=>{
    try{
      const row=JSON.parse(fs.readFileSync(file+suffix))
      check(row)
      return row
    }catch{return null}
  }
  function check(row){
    const cert=new X509Certificate(row.certificate)
    if(!/^host-[a-f0-9-]{36}$/.test(row.device)||cert.subject!=='CN='+row.device||
       cert.subjectAltName!=='URI:urn:amble:'+b.site+':device:'+row.device.slice(5)||
       !cert.verify(new X509Certificate(b.deviceCa).publicKey)||cert.ca||
       Date.parse(cert.validFrom)>Date.now()||Date.parse(cert.validTo)<=Date.now())throw Error('DEVICE_INVALID')
    return cert
  }
  let current=read(''),pending=read('.pending'),unlocked
  const info=()=>{const row=pending||current;return row?{id:row.device,expires:new X509Certificate(row.certificate).validTo}:{id:null}}
  function forget(){
    pending=current=unlocked=null
    for(const suffix of ['','.pending'])fs.rmSync(file+suffix,{force:true})
  }
  function credentials(row){
    const key=unlocked?.sealed===row.sealed?unlocked.key:encryption.decryptString(Buffer.from(row.sealed,'base64'))
    if(!check(row).checkPrivateKey(createPrivateKey(key)))throw Error('DEVICE_INVALID')
    unlocked={sealed:row.sealed,key}
    return {ca:b.ca,cert:row.certificate,key,rejectUnauthorized:true}
  }
  const edge=(url,body)=>request({ca:b.ca,rejectUnauthorized:true},b.ports.enroll,url,{body,peer:'enroll'})
  const auth=(row,url,body)=>request(credentials(row),b.ports.devices,url,{body,peer:'devices'})
  async function ack(){
    await auth(pending,'/device/confirm',{operation:pending.operation})
    fs.renameSync(file+'.pending',file)
    current=pending
    pending=null
  }
  async function connect(code,signal){
    const {manifest,signature}=await edge('/discovery')
    if(!verify(null,Buffer.from(JSON.stringify(manifest)),b.trust,Buffer.from(signature,'base64url'))||
      manifest.site!==b.site||manifest.expires<=Date.now()||manifest.build!==b.build||
      pins[manifest.connector.id]!==manifest.connector.digest)throw Error('SERVICE_MISMATCH')
    if(!encryption.isEncryptionAvailable())throw Error('STORAGE_UNAVAILABLE')
    try{
      if(pending)await ack()
      const status=current?await auth(current,'/device/status',{}):null
      if(current&&!status.rotate)return credentials(current)
      if(!current&&!/^[-\w]{43}$/.test(code||''))throw Error('PAIRING_INVALID')
      const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
      const key=privateKey.export({format:'pem',type:'pkcs8'})
      const sealed=encryption.encryptString(key).toString('base64')
      const spki=publicKey.export({format:'der',type:'spki'}).toString('base64url')
      const nonce=randomBytes(32).toString('base64url')
      const body={spki,nonce,code:status?.challenge||code}
      const bytes=Buffer.from(JSON.stringify([b.site,body.code,nonce,spki]))
      body.proof=sign('sha256',bytes,privateKey).toString('base64url')
      let result
      if(current){
        body.previous=sign('sha256',bytes,credentials(current).key).toString('base64url')
        result=await auth(current,'/device/rekey',body)
      }else{
        const {id}=await edge('/register',body)
        if(!/^[a-f0-9-]{36}$/.test(id))throw Error('PAIRING_INVALID')
        await openBrowser(b.portal+'/pair#'+id)
        for(let n=0;n<150;n++){
          await delay(1200,undefined,{signal})
          result=await edge('/poll',{id,nonce})
          if(result.certificate)break
        }
      }
      if(!result?.certificate||signal?.aborted)throw Error('PAIRING_INVALID')
      const row={...result,sealed}
      if(!check(row).checkPrivateKey(privateKey))throw Error('DEVICE_INVALID')
      const tmp=file+'.'+nonce
      fs.writeFileSync(tmp,JSON.stringify(row),{mode:0o600,flag:'wx'})
      fs.renameSync(tmp,file+'.pending')
      pending=row
      await ack()
      return credentials(current)
    }catch(e){
      if(e.message==='DEVICE_REVOKED')forget()
      throw e
    }
  }
  return {connect,info,forget}
}
