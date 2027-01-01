"""Provision an isolated Apple Silicon engine without changing ComfyUI's Python."""
import argparse,hashlib,json,os,platform,shutil,subprocess,sys,tempfile
from pathlib import Path

source=Path(__file__).resolve().parent
home=Path.home()/'Library/Application Support/Generation Studio/Local Engines'
models=Path.home()/'ComfyUI-Shared/models'
revision='4b54afe2434baa3811baf746a406174a5948e9ce'

def matches(path,sha):
    if len(sha)==64:
        with path.open('rb') as stream:
            h=hashlib.sha256()
            for chunk in iter(lambda:stream.read(4*1024**2),b''):
                h.update(chunk)
            return h.hexdigest()==sha
    return hashlib.sha1(f'blob {path.stat().st_size}\0'.encode()+path.read_bytes()).hexdigest()==sha

def weights(engine):
    for name,url,size,sha in json.loads((source/'weights.json').read_text()):
        if not name.startswith(engine+'/'):continue
        path=models/name
        path.parent.mkdir(parents=True,exist_ok=True)
        print('Checking',name,flush=True)
        if path.exists():
            if not matches(path,sha):raise ValueError(f'Existing file differs, left untouched at {path}')
            continue
        part=path.with_suffix(path.suffix+'.partial')
        # Anonymous requests only. Resume interrupted downloads in place.
        if not size or not part.exists() or part.stat().st_size<size:
            subprocess.run(['/usr/bin/curl','-q','--proto','=https','--proto-redir','=https','-fL','-C','-','--retry','6','-o',str(part),url],check=True)
        if not matches(part,sha):raise ValueError(f'Checksum mismatch for {name}. Inspect {part} before retrying.')
        os.link(part,path)
        part.unlink()

def setup(engine,local=None):
    dst=home/engine
    dst.mkdir(parents=True,exist_ok=True)
    for filename in ['run.py','requirements.lock']:
        shutil.copy2(source/engine/filename,dst/filename)
    shutil.copy2(source/'weights.json',home/'weights.json')
    python=dst/'.venv/bin/python'
    if local and not python.exists():
        # Local developer builds can reuse the exact tested environment.
        os.rename(local/'.venv',dst/'.venv')
    if not python.exists():
        subprocess.run(['uv','venv','--relocatable','--python','3.12',str(dst/'.venv')],check=True)
    if local is None:
        subprocess.run(['uv','pip','sync','--python',str(python),str(dst/'requirements.lock')],check=True)
    subprocess.run(['uv','pip','check','--python',str(python)],check=True)
    if engine=='fastmetal':
        if local:
            shutil.copytree(local/'vendor',dst/'vendor',dirs_exist_ok=True,ignore=shutil.ignore_patterns('__pycache__'))
        else:
            with tempfile.TemporaryDirectory() as temp:
                stage=Path(temp)
                shutil.copy2(source/engine/'prepare_vendor.py',stage)
                repo=stage/'fastvideo-src'
                subprocess.run(['git','init','-q',str(repo)],check=True)
                subprocess.run(['git','-C',str(repo),'fetch','--depth','1','https://github.com/hao-ai-lab/FastVideo.git',revision],check=True)
                subprocess.run(['git','-C',str(repo),'checkout','-q','--detach',revision],check=True)
                subprocess.run([str(python),'-I',str(stage/'prepare_vendor.py')],check=True)
                shutil.copytree(stage/'vendor',dst/'vendor',dirs_exist_ok=True)
        subprocess.run([str(python),'-I',str(dst/'run.py'),'--self-test','--crop-height','720'],check=True)
    else:
        subprocess.run([str(python),'-I','-c','import h3_image_mlx, mlx.core'],check=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('engine',choices=('fastmetal','h3image'))
    parser.add_argument('--with-weights',action='store_true',help='Download public weights and verify hashes. Skip matching files.')
    args=parser.parse_args()
    if platform.system()!='Darwin' or platform.machine()!='arm64':
        sys.exit('Use an Apple Silicon Mac for these MLX workers.')
    if not shutil.which('uv'):sys.exit('Install uv and run setup again.')
    setup(args.engine)
    if args.with_weights:weights(args.engine)
