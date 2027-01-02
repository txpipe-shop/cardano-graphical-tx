import type { PropsWithChildren } from "react";

export interface InfoCardProps {
  header?: React.ReactNode;
  border?: "solid" | "dashed";
  shadow?: boolean;
  bg?: "surface" | "background";
  className?: string;
}

export function InfoCard({
  header,
  border = "dashed",
  shadow = true,
  bg = "surface",
  className = "",
  children,
}: PropsWithChildren<InfoCardProps>) {
  const borderClass = border === "dashed" ? "border-2 border-dashed" : "border";
  const shadowClass = shadow ? "shadow-md" : "shadow-none";
  const bgClass = bg === "surface" ? "bg-surface" : "bg-background";

  return (
    <div
      className={`flex flex-col relative overflow-hidden h-auto text-foreground box-border rounded-large ${borderClass} border-border ${shadowClass} ${bgClass} ${className}`}
    >
      {header && (
        <div className="flex p-3 z-10 w-full justify-start items-center shrink-0 subpixel-antialiased rounded-t-large pb-2 font-semibold text-p-primary">
          {header}
        </div>
      )}
      <div
        className={`relative flex w-full p-3 flex-auto flex-col h-auto break-words text-left overflow-y-auto subpixel-antialiased ${header ? "pt-0" : ""}`}
      >
        {children}
      </div>
    </div>
  );
}
