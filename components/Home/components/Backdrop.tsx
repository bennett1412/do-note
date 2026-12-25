import { motion } from "framer-motion";
import styles from "../styles/backdrop.module.scss";

type BackdropProps = {
  onClick: () => void;
};

const Backdrop = ({ onClick }: BackdropProps) => {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onClick={onClick}
      className={styles.backdrop}
    />
  );
};

export default Backdrop;
