from FlagEmbedding import FlagReranker

reranker = FlagReranker(
    "BAAI/bge-reranker-v2-m3",
    devices="cpu",
    use_fp16=False
)

query = "Bacillus ảnh hưởng thế nào đến chất lượng nước nuôi tôm?"

chunks = [
    "Bacillus probiotics reduce ammonia and nitrite.",
    "Shrimp farming is an important industry.",
    "Python is a programming language."
]

scores = reranker.compute_score(
    [[query, chunk] for chunk in chunks],
    normalize=True,
    batch_size=2
)

for chunk, score in sorted(
    zip(chunks, scores),
    key=lambda x: x[1],
    reverse=True
):
    print(f"{score:.4f} | {chunk}")