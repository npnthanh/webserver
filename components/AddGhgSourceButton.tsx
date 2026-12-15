"use client";

import { BTN_PRIMARY } from "@/components/ui/buttons";
import { useEffect, useState } from "react";

export function AddGhgSourceButton() {
  const [formOpen, setFormOpen] = useState(false);

  useEffect(() => {
    function onFormOpen(event: Event) {
      setFormOpen(Boolean((event as CustomEvent<boolean>).detail));
    }
    window.addEventListener("ems-ghg-form-open", onFormOpen);
    return () => window.removeEventListener("ems-ghg-form-open", onFormOpen);
  }, []);

  if (formOpen) return null;

  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event("ems-ghg-open-form"))}
      className={BTN_PRIMARY}
    >
      <span className="text-base leading-none font-bold">+</span>
      Thêm mới nguồn phát thải
    </button>
  );
}
