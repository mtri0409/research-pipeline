import os
import json
import time
import numpy as np
from typing import TypedDict, List, Dict, Any
from sentence_transformers import SentenceTransformer
from langgraph.graph import StateGraph, START, END


def l2_normalize(mat: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(mat, axis=-1, keepdims=True)
    return mat / np.clip(norms, 1e-10, None)


class HiKVPRetriever:
    """Bộ truy xuất phân cấp 3 tầng (Root -> Inter1 -> Leaf) của AtlasKV."""

    def __init__(self, data_dir: str, dataset_name: str, model_name: str = "all-MiniLM-L6-v2"):
        prefix = os.path.join(data_dir, f"{dataset_name}_{model_name}_embd_key")
        self.encoder = SentenceTransformer(f"sentence-transformers/{model_name}")

        with open(os.path.join(data_dir, f"{dataset_name}.json"), "r", encoding="utf-8") as f:
            self.records = json.load(f)

        # Nạp vector 3 tầng (dùng mmap_mode='r' cho leaf để tiết kiệm RAM)
        self.root_emb = l2_normalize(np.load(f"{prefix}_root.npy"))
        self.inter1_emb = l2_normalize(np.load(f"{prefix}_inter1.npy"))
        self.leaf_emb = np.load(f"{prefix}.npy", mmap_mode="r")

        # Nạp bảng ánh xạ cụm (Cluster ID -> danh sách ID tầng dưới)
        with open(f"{prefix}_root_c2id_mapping.json", "r", encoding="utf-8") as f:
            self.root_c2id = json.load(f)
        with open(f"{prefix}_inter1_c2id_mapping.json", "r", encoding="utf-8") as f:
            self.inter1_c2id = json.load(f)

    def search(
        self,
        query: str,
        top_root: int = 3,
        top_inter: int = 10,
        top_k: int = 3,
        score_threshold: float = 0.45,
    ) -> Dict[str, Any]:
        t0 = time.perf_counter()
        q_emb = self.encoder.encode([query], normalize_embeddings=True)[0]

        # Tầng 1: Tỉa nhánh ở Root
        root_scores = self.root_emb @ q_emb
        best_roots = np.argsort(root_scores)[::-1][:top_root]
        cand_inter_ids = []
        for r_idx in best_roots:
            cand_inter_ids.extend(self.root_c2id.get(str(int(r_idx)), []))
        cand_inter_ids = list(set(cand_inter_ids))

        # Tầng 2: Tỉa nhánh ở Intermediate 1
        if cand_inter_ids:
            inter_sub = self.inter1_emb[cand_inter_ids]
            inter_scores = inter_sub @ q_emb
            best_local_inter = np.argsort(inter_scores)[::-1][:top_inter]
            best_inters = [cand_inter_ids[i] for i in best_local_inter]
        else:
            best_inters = []

        cand_leaf_ids = []
        for i_idx in best_inters:
            cand_leaf_ids.extend(self.inter1_c2id.get(str(int(i_idx)), []))
        cand_leaf_ids = list(set(cand_leaf_ids))

        # Tầng 3: Chấm điểm chính xác trên tập ứng viên Leaf đã thu hẹp
        hits = []
        if cand_leaf_ids:
            leaf_sub = l2_normalize(np.array(self.leaf_emb[cand_leaf_ids], dtype=np.float32))
            leaf_scores = leaf_sub @ q_emb
            best_local_leaf = np.argsort(leaf_scores)[::-1][:top_k]
            for loc_idx in best_local_leaf:
                score = float(leaf_scores[loc_idx])
                if score < score_threshold:
                    continue
                real_id = int(cand_leaf_ids[loc_idx])
                item = self.records[real_id]
                hits.append({
                    "id": real_id,
                    "key": item.get("key_string", ""),
                    "value": item.get("A", item.get("description", "")),
                    "score": round(score, 4),
                })

        latency_ms = round((time.perf_counter() - t0) * 1000, 2)
        return {
            "hits": hits,
            "pruned_candidates": len(cand_leaf_ids),
            "total_kb": len(self.records),
            "latency_ms": latency_ms,
        }


# --- ĐÓNG GÓI VÀO LANGGRAPH ---
class AgentState(TypedDict):
    query: str
    retrieval_meta: Dict[str, Any]
    answer: str


retriever = HiKVPRetriever(
    data_dir=os.path.expanduser(os.getenv("ATLASKV_DATA_DIR", "~/AtlasKV/test_data")),
    dataset_name=os.getenv("ATLASKV_DATASET_NAME", "synthetic_data_qkv"),
)


def atlaskv_node(state: AgentState) -> Dict[str, Any]:
    res = retriever.search(state["query"], top_root=3, top_inter=10, top_k=3)
    return {"retrieval_meta": res}


def responder_node(state: AgentState) -> Dict[str, Any]:
    meta = state["retrieval_meta"]
    hits = meta["hits"]
    if not hits:
        return {"answer": "Không tìm thấy tri thức khớp ngưỡng trong AtlasKV."}

    lines = [
        f"Truy xuất từ {meta['pruned_candidates']}/{meta['total_kb']} keys trong {meta['latency_ms']} ms:"
    ]
    for h in hits:
        lines.append(f"- [{h['score']}] {h['key']} -> {h['value']}")
    return {"answer": "\n".join(lines)}


graph_builder = StateGraph(AgentState)
graph_builder.add_node("atlaskv_retrieve", atlaskv_node)
graph_builder.add_node("respond", responder_node)
graph_builder.add_edge(START, "atlaskv_retrieve")
graph_builder.add_edge("atlaskv_retrieve", "respond")
graph_builder.add_edge("respond", END)

atlaskv_agent = graph_builder.compile()

if __name__ == "__main__":
    out = atlaskv_agent.invoke({"query": "What is the purpose of Elara Moonshadow?"})
    print(out["answer"])
