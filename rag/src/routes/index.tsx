import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowDown, ArrowRight, BookOpen, FileSearch, FileText, LibraryBig, MessageSquareText } from "lucide-react";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return (
    <main id="main-content" className="page-shell home-page">
      <section className="home-hero">
        <div className="hero-copy">
          <p className="eyebrow"><span /> Không gian nghiên cứu</p>
          <h1>Hỏi tài liệu.<br /><em>Đọc bằng chứng.</em></h1>
          <p className="hero-description">Tra cứu kho bài báo khoa học, nhận câu trả lời có trích dẫn và mở đoạn trích để kiểm chứng từng ý.</p>
          <Button asChild className="hero-cta"><Link to="/chat">Bắt đầu trò chuyện <ArrowRight size={18} /></Link></Button>
        </div>
        <figure className="research-figure" aria-label="Từ tài liệu, truy hồi bằng chứng để tạo câu trả lời có trích dẫn">
          <div className="figure-line"><span /><span /><span /></div>
          <div className="diagram">
            <div className="diagram-node"><FileText size={22} /><span>Tài liệu</span></div>
            <div className="diagram-connector"><ArrowRight size={18} className="diagram-right" /><ArrowDown size={18} className="diagram-down" /></div>
            <div className="diagram-node diagram-key"><FileSearch size={23} /><span>Truy hồi</span></div>
            <div className="diagram-connector"><ArrowRight size={18} className="diagram-right" /><ArrowDown size={18} className="diagram-down" /></div>
            <div className="diagram-node"><BookOpen size={22} /><span>Trích dẫn</span></div>
          </div>
        </figure>
      </section>
      <section className="workspace-grid" aria-label="Công cụ nghiên cứu">
        <Link to="/chat" className="workspace-card">
          <span className="tile-icon"><MessageSquareText size={23} /></span>
          <span className="workspace-copy"><strong>Trò chuyện nghiên cứu</strong><span>Đặt câu hỏi trên kho tri thức hiện có và xem nguồn đi kèm câu trả lời.</span></span>
          <ArrowRight className="card-arrow" size={20} />
        </Link>
        <Link to="/knowledge" className="workspace-card">
          <span className="tile-icon"><LibraryBig size={23} /></span>
          <span className="workspace-copy"><strong className="flex flex-wrap items-center gap-2">Nạp tri thức <Badge>Đang phát triển</Badge></strong><span>Chọn tài liệu PDF để chuẩn bị nạp vào kho tri thức.</span></span>
          <ArrowRight className="card-arrow" size={20} />
        </Link>
      </section>
    </main>
  );
}
