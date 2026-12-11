"""Load the precomputed Docling memory and query AtlasKV from the terminal."""

import argparse
import json
import os
import resource
from pathlib import Path
import sys
from time import perf_counter

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "outputs/atlaskv-docling"
PREFIX = "docling_qkv_all-MiniLM-L6-v2_embd_"
WEIGHTS_BYTES = 17_134_266_368  # Tensor bytes from the Wiki step 3000 shard index.
sys.path[:0] = [str(ROOT / "AtlasKV/src"), str(ROOT / "AtlasKV")]
os.environ.setdefault("HF_HUB_OFFLINE", "1")

import numpy as np
import torch


@torch.inference_mode()
def load_memory(data_dir):
    from atlaskv.kb_encoder import KBEncoder
    from atlaskv.utils.train_utils import get_hierarchical_kg_embd

    def mapping(level, direction):
        path = data_dir / f"{PREFIX}key_{level}_{direction}_mapping.json"
        return json.loads(path.read_text())

    keys, inter, root, values = (
        np.load(data_dir / f"{PREFIX}{part}.npy", mmap_mode="r")
        for part in ("key", "key_inter1", "key_root", "value")
    )
    root_ids, inter_ids = mapping("root", "id2c"), mapping("inter1", "id2c")
    root_members, inter_members = mapping("root", "c2id"), mapping("inter1", "c2id")
    if keys.shape != values.shape:
        raise ValueError("Key and value arrays must have identical shapes.")
    for array in (keys, inter, root, values):
        if array.ndim != 2 or array.shape[1] != 384 or array.dtype != np.float32:
            raise ValueError(f"Expected float32 MiniLM embeddings with 384 columns, got {array.shape} {array.dtype}.")
        if not np.isfinite(array).all():
            raise ValueError("The memory contains non-finite embeddings.")
    for forward, reverse, parent_count, child_count in (
        (root_members, root_ids, len(root), len(inter)),
        (inter_members, inter_ids, len(inter), len(keys)),
    ):
        if set(forward) != {str(i) for i in range(parent_count)} or sorted(
            child for children in forward.values() for child in children
        ) != list(range(child_count)):
            raise ValueError("Cluster mappings do not cover the embedding rows.")
        if reverse != {str(child): int(parent) for parent, children in forward.items() for child in children}:
            raise ValueError("Cluster mappings disagree.")

    encoder = KBEncoder(
        encoder_name="all-MiniLM-L6-v2", projector_type="linear",
        endpoint_url="", endpoint_api_key="", out_dim=45_056,
        device=torch.device("cpu"), encoding_batch_size=128,
    ).eval()
    state = torch.load(data_dir / "encoder.pt", map_location="cpu", weights_only=True, mmap=True)
    expected = encoder.state_dict()
    # Sentence Transformers renamed this module in newer releases.
    if "base_model.0.model.embeddings.word_embeddings.weight" in expected:
        state = {name.replace("base_model.0.auto_model.", "base_model.0.model.", 1)
                 if name.startswith("base_model.0.auto_model.") else name: value
                 for name, value in state.items()}
    if any(not torch.equal(tensor, state[name]) for name, tensor in expected.items()
           if name.startswith("base_model.")):
        raise ValueError("The cached MiniLM backbone differs from the Wiki checkpoint.")
    encoder.load_state_dict(state, strict=True)
    del state, expected
    return get_hierarchical_kg_embd(
        encoder, np.arange(len(keys)), root_ids, inter_ids, root_members, inter_members,
        mode="eval", precomputed_embd=(keys, inter, root, values),
    )


def check_cuda(*, nf4):
    if not torch.cuda.is_available():
        raise RuntimeError("Native AtlasKV generation requires a visible CUDA device.")
    free, total = torch.cuda.mem_get_info()
    minimum = 7 * 2**30 if nf4 else WEIGHTS_BYTES
    if free < minimum:
        mode = "NF4 runtime preflight" if nf4 else "BF16 checkpoint weights alone"
        raise RuntimeError(f"{mode} requires at least {minimum / 2**30:.2f} GiB free. "
                           f"CUDA reports {free / 2**30:.2f}/{total / 2**30:.2f} GiB free.")
    if not nf4 and not torch.cuda.is_bf16_supported(including_emulation=False):
        raise RuntimeError("Choose --nf4 for CUDA devices without native BF16 support.")


def load_model(model_dir, tokenizer_dir, *, nf4=False):
    from transformers import AutoConfig, AutoTokenizer, BitsAndBytesConfig
    from atlaskv.models.llama3_model import AtlaskvLlamaForCausalLM, set_llama_attention_classes

    check_cuda(nf4=nf4)
    tokenizer = AutoTokenizer.from_pretrained(tokenizer_dir, padding_side="left")
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token
    config = AutoConfig.from_pretrained(model_dir)
    if (config.hidden_size, config.num_hidden_layers) != (4096, 32):
        raise ValueError("The Wiki step 3000 encoder requires the AtlasKV 4096-wide, 32-layer checkpoint.")
    config.atlaskv_load_full_checkpoint = True
    dtype = torch.float16 if nf4 else torch.bfloat16
    quantization = {}
    if nf4:
        quantization["quantization_config"] = BitsAndBytesConfig(
            load_in_4bit=True, bnb_4bit_quant_type="nf4",
            bnb_4bit_compute_dtype=dtype, bnb_4bit_use_double_quant=True,
        )
    set_llama_attention_classes(True)
    model, load_info = AtlaskvLlamaForCausalLM.from_pretrained(
        model_dir, config=config, device_map={"": 0}, torch_dtype=dtype,
        low_cpu_mem_usage=True, use_safetensors=True, attn_implementation="eager",
        output_loading_info=True, **quantization,
    )
    if any(load_info.values()):
        raise ValueError(f"AtlasKV Wiki checkpoint did not load cleanly: {load_info}")
    model.eval()
    model.generation_config.pad_token_id = tokenizer.pad_token_id
    return model, tokenizer


def prepare_memory(memory, model):
    # Keep inter, leaf and value tensors on CPU. Only the roots persist on GPU.
    dtype = model.get_input_embeddings().weight.dtype
    return (memory[0].to(device=model.device, dtype=dtype),
            *(tier.to(device="cpu", dtype=dtype) for tier in memory[1:4]),
            *memory[4:])


def report_resources(label, start, *, tokens=None):
    torch.cuda.synchronize()
    peak_ram = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 2**20
    count = "" if tokens is None else f", {tokens} tokens"
    print(f"{label}: {perf_counter() - start:.2f} s{count}, "
          f"process peak RAM {peak_ram:.2f} GiB, CUDA peak allocated/reserved "
          f"{torch.cuda.max_memory_allocated() / 2**30:.2f}/"
          f"{torch.cuda.max_memory_reserved() / 2**30:.2f} GiB")


def generate_answer(model, tokenizer, question, memory, *, max_new_tokens=128):
    from atlaskv.models.kblam_config import AtlasKVConfig
    from atlaskv.utils.eval_utils import _format_Q_llama

    config = AtlasKVConfig(
        sep_query_head=True, kb_layer_frequency=3, use_hierarchial_kv=True,
        root_top_k_kb=3, inter_top_k_kb=10, leaf_top_k_kb=16,
    )
    inputs = tokenizer(_format_Q_llama(question), return_tensors="pt").to(model.device)
    torch.cuda.synchronize()
    torch.cuda.reset_peak_memory_stats()
    start = perf_counter()
    with torch.inference_mode():
        tokens = model.generate(
            **inputs, kb_kvs=memory, kb_config=config, do_sample=False, num_beams=1,
            max_new_tokens=max_new_tokens, output_attentions=False,
        )
    continuation = tokens[0, inputs.input_ids.shape[1]:]
    report_resources("KV off" if memory is None else "KV on", start, tokens=continuation.numel())
    return tokenizer.decode(continuation, skip_special_tokens=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("check-memory", "retrieve", "generate"))
    parser.add_argument("questions", nargs="*")
    parser.add_argument("--data-dir", type=Path, default=DATA)
    parser.add_argument("--model-dir", type=Path, help="Local AtlasKV Wiki step 3000 Llama checkpoint")
    parser.add_argument("--tokenizer-dir", type=Path, help="Local Llama 3.1 8B Instruct tokenizer")
    parser.add_argument("--compare", action="store_true", help="Also generate with KV memory disabled")
    parser.add_argument("--max-new-tokens", type=int, default=128)
    parser.add_argument("--nf4", action="store_true", help="Load NF4 weights with FP16 computation")
    args = parser.parse_intermixed_args()
    if args.max_new_tokens < 1:
        parser.error("--max-new-tokens must be positive.")
    if args.mode != "check-memory" and not args.questions:
        parser.error("Provide at least one quoted question.")
    if args.mode == "retrieve":
        os.environ["ATLASKV_DATA_DIR"] = str(args.data_dir.resolve())
        os.environ["ATLASKV_DATASET_NAME"] = "docling_qkv"
        from test_retrieval_lg import atlaskv_agent

        print("MiniLM cosine retrieval, returning evidence excerpts")
        for question in args.questions:
            print(question, atlaskv_agent.invoke({"query": question})["answer"], sep="\n")
        return
    if args.mode == "generate":
        check_cuda(nf4=args.nf4)
        if not args.model_dir or not args.tokenizer_dir:
            parser.error("generate requires --model-dir and --tokenizer-dir.")

    memory = load_memory(args.data_dir)
    for name, tensor in zip(("root", "inter1", "key", "value"), memory[:4]):
        if tensor.dtype != torch.bfloat16 or any(
            not torch.isfinite(batch).all().item() for batch in tensor.split(128)
        ):
            raise ValueError(f"Invalid projected {name} tensor.")
        print(f"{name} {tuple(tensor.shape)} {tensor.dtype}")
    if args.mode == "check-memory":
        return

    torch.cuda.reset_peak_memory_stats()
    start = perf_counter()
    model, tokenizer = load_model(args.model_dir, args.tokenizer_dir, nf4=args.nf4)
    memory = prepare_memory(memory, model)
    report_resources("Model load and memory placement", start)
    for question in args.questions:
        print(question)
        print("KV on:", generate_answer(model, tokenizer, question, memory,
                                       max_new_tokens=args.max_new_tokens))
        if args.compare:
            print("KV off:", generate_answer(model, tokenizer, question, None,
                                            max_new_tokens=args.max_new_tokens))


if __name__ == "__main__":
    main()
