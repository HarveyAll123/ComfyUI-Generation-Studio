"""Extract the MLX-only runtime from an audited, pinned FastVideo source tree."""
from pathlib import Path
import subprocess, ast, shutil, hashlib

here=Path(__file__).resolve().parent
repo=here/'fastvideo-src'
commit='4b54afe2434baa3811baf746a406174a5948e9ce'
assert subprocess.check_output(['git','-C',str(repo),'rev-parse','HEAD'],text=True).strip()==commit
subprocess.run(['git','-C',str(repo),'diff','--quiet','HEAD'],check=True)
root=here/'vendor'
def put(name,text):
    path=root/name
    path.parent.mkdir(exist_ok=True,parents=True)
    path.write_text(text)

def funcs(path,names):
    src=(repo/path).read_text()
    fn=[ast.get_source_segment(src,item) for item in ast.parse(src).body if isinstance(item,ast.FunctionDef) and item.name in names]
    assert len(fn)==len(names)
    return '\n\n'.join(fn)+'\n'

for pkg in ('fastvideo','fastvideo/layers','fastvideo/models','fastvideo/models/schedulers','fastvideo/mlx_runtime'):
    put(pkg+'/__init__.py', '# MLX subset of FastVideo. See LICENSE.\n')
for name in ('LICENSE','fastvideo/envs.py','fastvideo/logger.py','fastvideo/logging_utils/__init__.py','fastvideo/logging_utils/formatter.py'):
    put(name,(repo/name).read_text())
for module in ('fastwan','wan22','wan22_sample','checkpoint','checkpoint_compat','sampling','memory','windowed_attention','wan_vae','refine','quant_backends'):
    name='fastvideo/mlx_runtime/'+module+'.py'
    put(name,(repo/name).read_text())
# Include just the embedding arithmetic. No distributed imports or CUDA classes.
name='fastvideo/layers/rotary_embedding.py'
src=(repo/name).read_text()
header=src[:src.index('from fastvideo.distributed')]
utils=funcs(name, ['_to_tuple','get_meshgrid_nd','get_1d_rotary_pos_embed','get_nd_rotary_pos_embed'])
tail=src[src.index('_ROTARY_POS_EMBED_CACHE:'):src.index('_ROPE_DICT:')]
put(name,header+'# Modified to include only the local RoPE functions.\n'+utils+'\n'+tail.replace('sp_group = get_sp_group()','raise ValueError("Single GPU inference only")').replace('        sp_rank = sp_group.rank_in_group\n        sp_world_size = sp_group.world_size\n',''))
# FastVideo only uses the initial scheduler tables. Keep that exact code without
# importing the general Diffusers framework, SciPy and unrelated GPU backends.
name='fastvideo/models/schedulers/scheduling_flow_match_euler_discrete.py'
src=(repo/name).read_text()
header=src[:src.index('import math')]
tables=src[src.index('        timesteps = np.linspace(1,'):src.index('        self._step_index:')]
put(name, header+'''# Modified to extract the default training scheduler arrays for MLX DMD.
import numpy as np
import torch

class FlowMatchEulerDiscreteScheduler:
    def __init__(self, shift=1.0):
        num_train_timesteps = 1000
        use_dynamic_shifting = False
'''+tables+'''        self.sigmas = sigmas.to("cpu")
''')
# Use official encoder + rotary setup, only local files and safetensors.
name='examples/inference/basic/mlx_wan_prompt_to_video.py'
code=funcs(name,['_torch_device','_torch_dtype','encode_prompt','make_rotary_embeddings'])
code=code.replace('torch_dtype=dtype,','dtype=dtype,').replace('low_cpu_mem_usage=True,','use_safetensors=True,').replace('model_root / "tokenizer", local_files_only=True','model_root / "tokenizer", local_files_only=True, trust_remote_code=False')
put('wan_utils.py', '''# SPDX-License-Identifier: Apache-2.0
# Modified excerpt from FastVideo examples/inference/basic/mlx_wan_prompt_to_video.py.
from pathlib import Path
from fastvideo.mlx_runtime.memory import cleanup_torch_mps
'''+code)
