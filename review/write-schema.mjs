import {writeFileSync} from 'node:fs';
import {schema} from './schema.mjs';
writeFileSync(new URL('../spec/manifest.schema.json',import.meta.url),JSON.stringify(schema,null,2)+'\n');
