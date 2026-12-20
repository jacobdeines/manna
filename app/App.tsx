import { StatusBar } from "expo-status-bar";
import React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Feed } from "./src/components/Feed";
import { TranslationProvider } from "./src/translation";

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <TranslationProvider>
        <Feed />
      </TranslationProvider>
    </SafeAreaProvider>
  );
}
