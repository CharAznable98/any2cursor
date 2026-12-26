// Native version fields need numbers. Keep the full SemVer in app.asar.
export function releaseVersion(tag){
  const match=typeof tag==='string'&&/^v(\d+\.\d+\.\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/.exec(tag);
  if(!match||tag.length>128||match[1].split('.').some(n=>/^0\d/.test(n)||Number(n)>65535)
    ||match[2]?.split('.').some(n=>/^0\d+$/.test(n))){
    throw new Error('版本标签应为 v1.2.3 或 v1.2.3-preview.1，每个主版本数字须在 0 到 65535 之间。');
  }
  return {tag,version:tag.slice(1),platformVersion:match[1],prerelease:Boolean(match[2])};
}

export function buildVersion(pkg){
  return releaseVersion(process.env.A2C_RELEASE_TAG??'v'+pkg.version);
}
