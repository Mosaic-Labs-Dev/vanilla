// The app menu: the standard roles (so copy and paste work, including pasting
// an API key) plus the app's own pages. Plain data, so it can be tested without
// Electron; main.ts passes it to Menu.buildFromTemplate.

export interface MenuItem {
  label?: string;
  role?: string;
  accelerator?: string;
  type?: "separator";
  click?: () => void;
  submenu?: MenuItem[];
}

export interface MenuPages {
  study(): void;
  courses(): void;
  settings(): void;
  firstOpen(): void;
}

export function menuTemplate(platform: NodeJS.Platform, open: MenuPages): MenuItem[] {
  const pages: MenuItem[] = [
    { label: "Study", accelerator: "CmdOrCtrl+1", click: () => open.study() },
    { label: "Courses", accelerator: "CmdOrCtrl+2", click: () => open.courses() },
    { label: "Exam date and lessons…", accelerator: "CmdOrCtrl+3", click: () => open.firstOpen() },
    { label: "Settings…", accelerator: "CmdOrCtrl+,", click: () => open.settings() },
  ];
  return [
    ...(platform === "darwin" ? [{ role: "appMenu" }] : []),
    {
      label: "Vanilla",
      submenu: [
        ...pages,
        { type: "separator" },
        { role: platform === "darwin" ? "close" : "quit" },
      ],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
}
