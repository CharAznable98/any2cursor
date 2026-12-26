"""Bundle and re-open the model packages. Uses only assembled local files."""
from pathlib import Path
import json,os,sys
from zipfile import ZipFile,ZIP_DEFLATED
from hashlib import sha256

here=Path(__file__).resolve().parent
repo=here.parents[1]
build=here/'build'
release=Path(os.environ.get('OUT',str(build))).resolve()
release.mkdir(parents=True,exist_ok=True)
def pack(name,entries):
    path=release/name
    tmp=path.with_suffix('.part')
    with ZipFile(tmp,'w',compression=ZIP_DEFLATED,compresslevel=6) as z:
        for name,src in entries.items():
            assert not name.startswith('/') and '..' not in Path(name).parts
            assert src.is_file() and src.stat().st_size>0,src
            z.write(src,name)
    with ZipFile(tmp) as z:
        assert set(z.namelist())==set(entries)
        assert z.testzip() is None
        for name,src in entries.items():
            assert sha256(z.read(name)).digest()==sha256(src.read_bytes()).digest(),name
    tmp.replace(path)
    print(path,'bytes',path.stat().st_size,'checked',len(entries),'files')

parts=('model.glb','manifest.json')
cursor={name:repo/'examples/nunu-desktop'/name for name in parts}
detail={name:repo/'examples/nunu'/name for name in parts}
def sources():
    # Include both local example definitions so that the editor build has
    # the same inputs. Models under test will be rebuilt from scratch.
    files={'LICENSE':repo/'LICENSE','重建说明.txt':here/'重建说明.txt'}
    for p in sorted(here.iterdir()):
        if p.is_file() and p.suffix in ('.cpp','.py','.html','.css','.mjs','.sh','.md'):
            files[p.relative_to(repo).as_posix()]=p
    for d in ('review','spec','examples/miso','examples/pepper'):
        for p in sorted((repo/d).iterdir()):
            if p.is_file() and not p.name.startswith('.'):
                files[p.relative_to(repo).as_posix()]=p
    # The SDK tests run the published examples directly from these files.
    for doc in ('02-architecture','03-packages','05-fast-orbit','06-rules'):
        files[f'docs/{doc}.md']=repo/'docs'/f'{doc}.md'
    files['examples/nunu/manifest.json']=detail['manifest.json']
    return files
if '--source' in sys.argv:
    pack('Kotone-Nunu-Source.zip',sources())
    sys.exit(0)

# The artwork can be built without the desktop host. When the desktop release is
# available, embed that exact ZIP, including its canonical manifest format.
cursor_name='Kotone-Nunu-Cursor.zip'
cursor_zip=release/cursor_name
if os.getenv('CURSOR_ZIP'):
    published=Path(os.environ['CURSOR_ZIP']).resolve()
    with ZipFile(published) as z:
        if (sorted(z.namelist())!=sorted(parts)
                or z.getinfo('model.glb').file_size!=cursor['model.glb'].stat().st_size
                or z.getinfo('manifest.json').file_size>65536
                or z.read('model.glb')!=cursor['model.glb'].read_bytes()
                or json.loads(z.read('manifest.json'))!=json.loads(cursor['manifest.json'].read_bytes())):
            raise ValueError('CURSOR_ZIP does not match the desktop model and manifest')
    if published!=cursor_zip:
        tmp=cursor_zip.with_suffix('.part')
        tmp.write_bytes(published.read_bytes())
        tmp.replace(cursor_zip)
else:
    pack(cursor_name,cursor)
if '--cursor' in sys.argv:sys.exit(0)

entries={cursor_name:cursor_zip,'LICENSE':repo/'LICENSE',
         'Kotone-Nunu.html':build/'Kotone-Nunu.html','Kotone-Nunu.blend':build/'Kotone-Nunu.blend',
         'Kotone-Nunu.mp4':build/'Kotone-Nunu.mp4','Any2Cursor-Kotone-Nunu.html':repo/'review/dist/Any2Cursor-Kotone-Nunu.html',
         '使用说明.md':here/'使用说明.md'}
for p in ['Kotone-Nunu.png','Kotone-Nunu-views.png','Kotone-Nunu-hug.png']:entries['renders/'+p]=build/p
for folder,content in [('cursor',cursor),('detail',detail)]:
    entries.update({folder+'/'+name:file for name,file in content.items()})
entries['Kotone-Nunu-Guide.pdf']=build/'Kotone-Nunu-Guide.pdf'
entries.update({'source/'+name:path for name,path in sources().items()})
pack('Kotone-Nunu.zip',entries)
