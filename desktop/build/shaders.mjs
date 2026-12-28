import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

// Include plain text, not a runtime dependency on developer tools. Both
// backends share one light model and compile it with the system driver.
export function shaders(dir,platform) {
  const read=name=>readFileSync('native/studio.'+name,'utf8');
  const source=read(platform==='win32'?'hlsl':'metal').replace('#include "studio.inc"',read('inc'));
  writeFileSync(join(dir,'studio.h'),'static const char studio[] =\n'+
      source.split('\n').map(line=>JSON.stringify(line+'\n')).join('\n')+';\n');
}
