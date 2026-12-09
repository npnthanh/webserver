/** Khoá localStorage lưu lựa chọn giao diện sáng/tối (components/ui/ThemeToggle.tsx). */
export const THEME_KEY = "ems-theme";

/** Chạy trong <head> trước khi trang hiện để không bị nháy nền sáng khi người dùng đã chọn giao diện tối. */
export const THEME_INIT_SCRIPT = `try{if(localStorage.getItem("${THEME_KEY}")==="dark")document.documentElement.classList.add("dark")}catch(e){}`;
