import "./ui/style.css";
import { mountApp } from "./ui/app";
import { inject } from "@vercel/analytics";

inject();
mountApp();