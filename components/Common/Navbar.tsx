import { useRef, useState, useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import clsx from "clsx";
import OfflineToggle from "./OfflineToggle";
import SyncIndicator from "./SyncIndicator";
import styles from "./styles/navbar.module.scss";
import { FiLogOut, FiSearch, FiX } from "react-icons/fi";
import { useSession } from "@/hooks/useSession";
import useStore from "@/hooks/useStore";
import Menu, { MenuDivider, MenuItem } from "./Menu";

const Navbar = () => {
	const { user, signOut } = useSession();
	const searchQuery = useStore((state) => state.searchQuery);
	const setSearchQuery = useStore((state) => state.setSearchQuery);
	const [searchOpen, setSearchOpen] = useState(false);
	const inputRef = useRef<HTMLInputElement | null>(null);

	const isExpanded = searchOpen || searchQuery.length > 0;

	useEffect(() => {
		if (searchOpen) {
			inputRef.current?.focus();
		}
	}, [searchOpen]);

	const handleLogout = async () => {
		signOut();
	};

	const closeSearch = () => {
		setSearchQuery("");
		setSearchOpen(false);
	};

	return (
		<nav className={styles.nav}>
			<Link className={styles.logo} href="/">
				DoNote
			</Link>
			<div className={styles.more_ops}>
				{user.id && (
					<>
						<div
							className={clsx(styles.search_wrapper, {
								[styles.search_open]: isExpanded,
							})}
						>
							<button
								type="button"
								onClick={() => {
									if (isExpanded) {
										inputRef.current?.focus();
									} else {
										setSearchOpen(true);
									}
								}}
								aria-label="Search notes"
								aria-expanded={isExpanded}
								className={styles.search_toggle}
							>
								<FiSearch size={18} />
							</button>
							<input
								ref={inputRef}
								type="search"
								value={searchQuery}
								tabIndex={isExpanded ? 0 : -1}
								onChange={(e) => setSearchQuery(e.target.value)}
								onBlur={() => {
									if (!searchQuery) {
										setSearchOpen(false);
									}
								}}
								onKeyDown={(e) => {
									if (e.key === "Escape") {
										closeSearch();
										e.currentTarget.blur();
									} else if (e.key === "Enter") {
										e.preventDefault();
										e.currentTarget.blur();
									}
								}}
								placeholder="Search notes..."
								enterKeyHint="search"
								aria-label="Search notes"
								className={styles.search_input}
							/>
							{isExpanded && (
								<button
									type="button"
									onMouseDown={(e) => e.preventDefault()}
									onClick={closeSearch}
									aria-label="Close search"
									className={styles.search_clear}
								>
									<FiX size={15} />
								</button>
							)}
						</div>
						<Menu
							//todo: change to custom next image component
							menuButton={
								<Image
									width={32}
									height={32}
									src={user.picture ?? ""}
									alt="profile-pic"
								/>
							}
							direction="bottom"
							offsetY={12}
							align="end"
							menuStyle={{ minWidth: "8rem", fontSize: "18px" }}
						>
							<MenuItem onClick={handleLogout} className={styles.menu_item}>
								<FiLogOut size={25} /> Logout
							</MenuItem>
							<MenuDivider />
							<MenuItem
								onClick={(e) => {
									e.stopPropagation();
									e.keepOpen = true;
								}}
								disabled
								className={styles.menu_item}
							>
								<OfflineToggle />
							</MenuItem>
						</Menu>
						<SyncIndicator />
					</>
				)}
			</div>
		</nav>
	);
};

export default Navbar;
