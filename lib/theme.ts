/** Khoá localStorage lưu lựa chọn giao diện "light" / "dark" / "system" (components/ui/ThemeToggle.tsx). */
export const THEME_KEY = "ems-theme";

/** Chạy trong <head> trước khi trang hiện để không bị nháy nền sáng khi người dùng đã chọn giao diện tối. */
export const THEME_INIT_SCRIPT = `try{var t=localStorage.getItem("${THEME_KEY}");if(t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`;
