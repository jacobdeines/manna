import { StatusBar } from "expo-status-bar";
import React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Feed } from "./src/components/Feed";

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Feed />
    </SafeAreaProvider>
  );
}
