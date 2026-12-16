import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";
import { BookOpen, FlaskConical, House, LibraryBig, MessageSquare, Moon, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../components/ui/button.tsx";
import styles from "../styles.css?url";

const themeKey = "research-rag-theme";
const themeInit = `try{const t=localStorage.getItem("${themeKey}");document.documentElement.classList.toggle("dark",t==="dark"||(!t&&matchMedia("(prefers-color-scheme: dark)").matches));}catch{}`;

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Research RAG · Không gian nghiên cứu" },
      { name: "description", content: "Tra cứu bài báo khoa học và đối chiếu câu trả lời với nguồn." },
    ],
    links: [{ rel: "stylesheet", href: styles }],
  }),
  shellComponent: RootDocument,
  component: Workspace,
  notFoundComponent: () => <main className="page-shell"><h1>Không tìm thấy trang</h1><Link to="/">Về trang chủ</Link></main>,
});

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" suppressHydrationWarning>
      <head><HeadContent /><script dangerouslySetInnerHTML={{ __html: themeInit }} /></head>
      <body>{children}<Scripts /></body>
    </html>
  );
}

function Workspace() {
  const toggleTheme = () => {
    const dark = document.documentElement.classList.toggle("dark");
    try { localStorage.setItem(themeKey, dark ? "dark" : "light"); } catch { /* Visual theme still changes. */ }
  };

  return (
    <>
      <a className="skip-link" href="#main-content">Đến nội dung chính</a>
      <header className="site-header">
        <div className="header-inner">
          <Link to="/" className="brand" aria-label="Research RAG · Trang chủ">
            <span className="brand-mark"><BookOpen size={20} strokeWidth={1.8} /></span>
            <span>Research<span className="brand-accent"> RAG</span></span>
          </Link>
          <nav aria-label="Điều hướng chính" className="top-nav">
            <Link to="/" activeOptions={{ exact: true }} activeProps={{ "aria-current": "page" }} className="nav-link"><House size={16} /><span>Trang chủ</span></Link>
            <Link to="/chat" activeProps={{ "aria-current": "page" }} className="nav-link"><MessageSquare size={16} /><span>Trò chuyện</span></Link>
            <Link to="/knowledge" activeProps={{ "aria-current": "page" }} className="nav-link"><LibraryBig size={16} /><span>Tri thức</span></Link>
            <Link to="/benchmark" activeProps={{ "aria-current": "page" }} className="nav-link"><FlaskConical size={16} /><span>Benchmark</span></Link>
          </nav>
          <Button type="button" size="icon" variant="outline" className="theme-toggle" onClick={toggleTheme} aria-label="Đổi giao diện sáng hoặc tối">
            <Moon size={18} className="dark:hidden" /><Sun size={18} className="hidden dark:block" />
          </Button>
        </div>
      </header>
      <Outlet />
    </>
  );
}
