"""CPU opt-in and marching-cubes table. No model weights, no inference."""
import os,sys,types,unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'ai-worker'))
from providers import generation_shap_e as provider
from sandbox import Sandbox

def torch_with_cuda(present):
    return types.SimpleNamespace(cuda=types.SimpleNamespace(is_available=lambda:present))

class CpuOptIn(unittest.TestCase):
    def test_device_needs_opt_in_without_cuda(self):
        for value,cuda,expected in ((None,False,None),('0',False,None),('1',False,'cpu'),('1',True,'cuda'),(None,True,'cuda')):
            with patch.dict(os.environ,{} if value is None else {'SCULTA_AI_ALLOW_CPU':value},clear=True):
                self.assertEqual(provider._device(torch_with_cuda(cuda)),expected)
                self.assertEqual('SCULTA_AI_ALLOW_CPU' in Sandbox().environment('shap-e'),value=='1')
    def test_marching_cubes_table(self):
        words=provider.MC_CASES
        self.assertEqual(len(words),256)
        self.assertEqual(sum(len(w)//3 for w in words if w!='-'),820)
        # Edges crossed by a surface depend only on which corners differ, so a
        # sign pattern and its inverse must cross the same edges.
        for case in range(256):
            self.assertEqual(set(words[case])-{'-'},set(words[255-case])-{'-'},case)
            self.assertTrue(set(words[case])<=set('0123456789ab-'))

if __name__=='__main__':unittest.main()
