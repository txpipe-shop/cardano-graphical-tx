"use client";

import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

const themeButtonClass =
  "inline-flex items-center justify-center box-border select-none whitespace-nowrap font-normal subpixel-antialiased min-w-10 w-10 h-10 rounded-medium transition bg-default/40 text-default-700 p-2 font-mono text-base shadow-md md:p-5 md:text-lg disabled:opacity-50 hover:opacity-hover active:scale-[0.97]";

export const ThemeButton = () => {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <button type="button" className={themeButtonClass} disabled>
        ◯
      </button>
    );
  }

  const currentTheme = resolvedTheme ?? theme ?? "light";
  const isDark = currentTheme === "dark";

  const toggleTheme = () => {
    setTheme(isDark ? "light" : "dark");
  };

  return (
    <button type="button" className={themeButtonClass} onClick={toggleTheme}>
      {isDark ? "☀️" : "🌙"}
    </button>
  );
};
