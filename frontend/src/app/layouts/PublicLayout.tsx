import { Outlet } from "react-router-dom";
import { Navigation } from "../../components/navigation/Navigation";
import { Footer } from "../../components/footer/Footer";

export function PublicLayout() {
  return (
    <div className="min-h-screen bg-soft-white">
      <Navigation />
      <main>
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}
