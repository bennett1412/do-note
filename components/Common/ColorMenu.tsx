import { IoIosColorPalette } from "react-icons/io";
import styles from "./styles/colormenu.module.scss";
import button from "./styles/button.module.scss";
import clsx from "clsx";
import Menu, { MenuButton } from "./Menu";
import { NOTE_COLORS } from "@/utils/common/noteColors";
import type { NoteColorId } from "@/utils/common/noteColors";

type ColorMenuProps = {
  setColor: (color: NoteColorId) => void;
};

const ColorMenu = ({ setColor }: ColorMenuProps) => {
  return (
    <Menu
      menuButton={
        <button title="change note color" className={clsx(button.button, button.toolbar_button)}>
          <IoIosColorPalette />
        </button>
      }
      direction={"bottom"}
      offsetY={12}
      align="center"
    >
      <div className={styles.color_grid}>
        {NOTE_COLORS.map(({ id, value }) => (
          <button
            key={id}
            className={styles.color_circle}
            type="button"
            onClick={() => setColor(id)}
            style={{ background: value }}
          />
        ))}
      </div>
    </Menu>
  );
};

export default ColorMenu;
