import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import { FloatingMenuPlugin } from "@tiptap/extension-floating-menu";
import clsx from "clsx";
import styles from "../../styles/floatmenu.module.scss";
import { MdFormatListBulleted } from "react-icons/md";
import { RxHeading } from "react-icons/rx";
import { BsUiChecks, BsCardImage } from "react-icons/bs";
import Button from "@/components/Common/Button";

type Props = { editor: Editor | null };

const FLOATING_MENU_PLUGIN_KEY = "floatingMenu";

const CustomFloatingMenu: React.FC<Props> = ({ editor }) => {
  const [menuEl, setMenuEl] = useState<HTMLDivElement | null>(null);

  // Mount Tippy's menu into a detached DOM node via a React portal.
  // @tiptap/extension-floating-menu calls element.remove() on init, which causes
  // React to throw "removeChild: not a child of this node" when unmounting the
  // built-in <FloatingMenu> wrapper.
  useEffect(() => {
    if (!editor || editor.isDestroyed) {
      setMenuEl(null);
      return;
    }

    const el = document.createElement("div");
    el.className = styles.float_menu;
    setMenuEl(el);

    const plugin = FloatingMenuPlugin({
      pluginKey: FLOATING_MENU_PLUGIN_KEY,
      editor,
      element: el,
      tippyOptions: { duration: 100 },
    });

    editor.registerPlugin(plugin);

    return () => {
      if (!editor.isDestroyed) {
        editor.unregisterPlugin(FLOATING_MENU_PLUGIN_KEY);
      }
      el.remove();
      setMenuEl(null);
    };
  }, [editor]);

  const addImage = useCallback(() => {
    const url = window.prompt("URL");
    if (url && editor) {
      editor.chain().focus().setImage({ src: url }).run();
    }
  }, [editor]);

  if (!editor || !menuEl) return null;

  return createPortal(
    <>
      <Button
        onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
        className={clsx({
          [styles.float_item]: true,
          [styles.is_active]: editor.isActive("heading", { level: 1 }),
        })}
      >
        <RxHeading />
      </Button>

      <Button
        onClick={() => editor.chain().focus().toggleBulletList().run()}
        className={clsx({
          [styles.float_item]: true,
          [styles.is_active]: editor.isActive("bulletList"),
        })}
      >
        <MdFormatListBulleted />
      </Button>
      <Button
        onClick={addImage}
        className={clsx({
          [styles.float_item]: true,
          [styles.is_active]: editor.isActive("image"),
        })}
      >
        <BsCardImage />
      </Button>
      <Button
        onClick={() => editor.chain().focus().toggleTaskList().run()}
        className={clsx({
          [styles.float_item]: true,
          [styles.is_active]: editor.isActive("taskList"),
        })}
      >
        <BsUiChecks />
      </Button>
    </>,
    menuEl,
  );
};

export default CustomFloatingMenu;
