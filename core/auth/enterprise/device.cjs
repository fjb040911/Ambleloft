'use strict'
const { generateKeyPairSync, sign, X509Certificate, createPrivateKey } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

// The application bundle supplies only a public trust anchor. A network reply
// cannot redirect login, select a new API authority, or authorize a new digest.
function createDevice({ root, bootstrap, encryption, pins, request }) {
  if(bootstrap?.version===2)return require('./trial-device.cjs').createTrialDevice(arguments[0])
  const file = path.join(root, 'host-device.v1')
  const ca = bootstrap?.ca
  let current, unlocked
  const info = () => (current ? { id: current.device, expires: current.expires } : { id: null })
  function validate(data) {
    const cert = new X509Certificate(data.certificate)
    if (
      !/^host-[a-f0-9-]{36}$/.test(data.device) ||
      cert.subject !== 'CN=' + data.device ||
      !cert.verify(new X509Certificate(ca).publicKey) ||
      typeof data.sealed !== 'string' ||
      Date.parse(cert.validTo) <= Date.now() ||
      Date.parse(cert.validFrom) > Date.now()
    )
      throw Error('DEVICE_INVALID')
    return { ...data, expires: cert.validTo }
  }
  try {
    current = validate(JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch {
    /* No usable credential. */
  }
  function forget() {
    current = unlocked = undefined
    try {
      fs.unlinkSync(file)
    } catch {
      /* A revoked credential is still refused by the server. */
    }
  }
  async function connect(code) {
    if (bootstrap?.version !== 1 || !ca || !new X509Certificate(ca).ca) throw Error('SITE_UNCONFIGURED')
    const edge = (route, body) =>
      request({ ca, rejectUnauthorized: true }, 19460, route, { body, peer: 'gateway' })
    const discovery = await edge('/discovery')
    if (
      discovery.version !== 1 ||
      !Array.isArray(discovery.services) ||
      !Object.entries(pins).every(([id, digest]) =>
        discovery.services.some((s) => s.id === id && s.digest === digest),
      )
    )
      throw Error('SERVICE_MISMATCH')
    if (current && Date.parse(current.expires) <= Date.now()) forget()
    if (!current) {
      if (typeof code !== 'string' || !/^[-\w]{43}$/.test(code)) throw Error('PAIRING_INVALID')
      if (!encryption.isEncryptionAvailable()) throw Error('STORAGE_UNAVAILABLE')
      const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
      const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
      const proof = sign(
        'sha256',
        Buffer.from('Ambleloft/device/v1/' + code + '/' + spki),
        privateKey,
      ).toString('base64url')
      const key = privateKey.export({ format: 'pem', type: 'pkcs8' })
      // Check the OS key store before spending the one-time pairing code.
      const sealed = encryption.encryptString(key).toString('base64')
      const result = await edge('/register', { code, spki, proof })
      const next = validate({ device: result.device, certificate: result.certificate, sealed })
      if (!new X509Certificate(next.certificate).checkPrivateKey(privateKey)) throw Error('DEVICE_INVALID')
      const temp = file + '.' + next.device
      fs.writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600 })
      fs.renameSync(temp, file)
      current = next
      unlocked = key
    }
    // Do not touch the keychain at startup or while using the unauthenticated Agent.
    if (!unlocked) {
      try {
        const key = encryption.decryptString(Buffer.from(current.sealed, 'base64'))
        if (!new X509Certificate(current.certificate).checkPrivateKey(createPrivateKey(key))) throw Error()
        unlocked = key
      } catch {
        throw Error('STORAGE_UNAVAILABLE')
      }
    }
    return { ca, cert: current.certificate, key: unlocked, rejectUnauthorized: true }
  }
  return { connect, info, forget }
}
module.exports = { createDevice }
