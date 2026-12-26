// Node adapter for fixtures and offline library tools. The desktop host uses
// the same commit protocol through its restricted application-data bridge.
import {mkdir,rm,copyFile,constants} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {atomicWrite,boundedRead,fingerprint} from './files.mjs';
import {createLibrary} from './library.mjs';

export function createStore(folder){
  const path=file=>join(folder,file);
  return createLibrary({
    boundedRead:(file,limit)=>boundedRead(path(file),limit),
    async atomicWrite(file,bytes){
      await mkdir(dirname(path(file)),{recursive:true});
      await atomicWrite(path(file),bytes);
    },
    removeFile:file=>rm(path(file),{force:true}),
    backup:(file,copy)=>copyFile(path(file),path(copy),constants.COPYFILE_EXCL),
    randomUUID,fingerprint
  });
}
