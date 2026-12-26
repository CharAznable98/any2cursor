// Windows version resources store each component in an unsigned 16-bit field.
export function isVersion(value){
  return typeof value==='string'&&/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(value)
    &&value.split('.').every(n=>!/^0\d/.test(n)&&Number(n)<=65535);
}

export function releaseVersion(value){
  if(!isVersion(value))throw new Error('版本号必须为 1.0.0 这样的三段数字，每段范围为 0 至 65535，不带前导零。');
  return value;
}

export function buildVersion(pkg){
  return releaseVersion(process.env.A2C_RELEASE_TAG??pkg.version);
}
