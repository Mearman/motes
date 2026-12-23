import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import "@mantine/spotlight/styles.css";
import { MantineProvider } from "@mantine/core";
import { ModalsProvider } from "@mantine/modals";
import { Notifications } from "@mantine/notifications";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { followOtherPages } from "./my-models/my-models.ts";
import { page } from "./page.css.ts";
import { notifications } from "./workbench/workbench.css.ts";
import { colorSchemeManager, defaultColorScheme, resolver, theme } from "./theme/theme.ts";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("index.html has no #root element");
}
document.documentElement.classList.add(page);
document.body.classList.add(page);
followOtherPages();
createRoot(root).render(
  <StrictMode>
    <MantineProvider
      colorSchemeManager={colorSchemeManager}
      cssVariablesResolver={resolver}
      defaultColorScheme={defaultColorScheme}
      theme={theme}
    >
      <ModalsProvider>
        <Notifications classNames={{ root: notifications }} position="bottom-right" />
        <App />
      </ModalsProvider>
    </MantineProvider>
  </StrictMode>,
);
