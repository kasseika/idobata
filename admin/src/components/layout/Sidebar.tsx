import React from "react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../../contexts/AuthContext";

const Sidebar: React.FC = () => {
  const { user } = useAuth();
  const links = [
    { to: "/", label: "ダッシュボード", exact: true },
    { to: "/themes", label: "テーマ管理", exact: false },
    { to: "/siteConfig/edit", label: "サイト設定", exact: true },
    { to: "/systemConfig/edit", label: "システム設定", exact: true },
    // ユーザーの追加は API 側でも admin に限られるため、admin にだけ表示する
    ...(user?.role === "admin"
      ? [{ to: "/users/new", label: "ユーザー追加", exact: true }]
      : []),
  ];

  return (
    <aside className="w-64 bg-background shadow-sm h-full">
      <nav className="mt-5 px-2">
        <ul>
          {links.map((link) => (
            <li key={link.to} className="mb-2">
              <NavLink
                to={link.to}
                end={link.exact}
                className={({ isActive }) =>
                  `block px-4 py-2 rounded-md ${
                    isActive
                      ? "bg-primary/20 text-primary"
                      : "text-foreground hover:bg-muted"
                  }`
                }
              >
                {link.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  );
};

export default Sidebar;
