import { BrandLockup } from "./Brand";
import { HolidayLights, LoginPines, LoginScene, LoginSnow } from "./HolidayDress";

export function AuthScreen({ children }: { children: React.ReactNode }) {
  return (
    <main className="login">
      <HolidayLights wide />
      <section className="login-art">
        <LoginScene />
        <LoginSnow />
        <BrandLockup />
      </section>
      <div className="login-form">
        <LoginPines />
        {children}
      </div>
    </main>
  );
}
