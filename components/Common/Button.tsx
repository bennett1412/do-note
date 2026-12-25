import type React from "react";
import type { FC } from "react";
import styles from "./styles/button.module.scss";
import clsx from "clsx";

export interface ButtonProps extends React.ComponentPropsWithoutRef<"button"> {
	specialProp?: string;
}

const Button: FC<ButtonProps> = ({
	children,
	className,
	type = "button",
	specialProp: _specialProp,
	...rest
}) => {
	return (
		<button
			type={type}
			className={clsx(styles.button, className ?? "")}
			{...rest}
		>
			{children}
		</button>
	);
};

export default Button;
