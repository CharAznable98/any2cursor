// Reuse recorded inputs and expectations from the standalone authoring SDK.
// Data flows only from the SDK to the independent Rust process.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {root,run} from '../build/targets.mjs';

process.chdir(root);
run(process.env.CARGO||'cargo',['build','--locked','--examples']);
const exe=resolve(process.env.CARGO_TARGET_DIR||'target','debug/examples/verify_trace'+(process.platform==='win32'?'.exe':''));
const source=spawn(process.execPath,['tests/trace.mjs'],{stdio:['ignore','pipe','inherit']});
const sink=spawn(exe,[],{stdio:['pipe','inherit','inherit']});
const [a,b]=await Promise.all([once(source,'close'),once(sink,'close'),pipeline(source.stdout,sink.stdin)]);
if(a[0]!==0||b[0]!==0)throw new Error('作品兼容性回放失败。');
run(process.execPath,['tests/geometry.mjs']);

run(process.execPath,['tests/works.mjs']);
