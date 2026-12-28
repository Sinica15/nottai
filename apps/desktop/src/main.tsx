import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { qc } from "./api";
import { App } from "./App";
import "./styles.css";
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={qc}><App /></QueryClientProvider>);
