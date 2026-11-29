import Link from "next/link";
import { getCurrentUser } from "@/lib/auth/user";

import LogoutButton from "../app/components/Logoutbutton";

import SiteLayout from "../app/components/SiteLayout";

export default async function Home() {
  const user = await getCurrentUser();

  return (
    <SiteLayout>
       <div className="flex min-h-screen flex-col items-center bg-[#f6f8fa] px-4 py-10 text-[#1f2328]">
          <Link href="/" className="mb-6 text-2xl font-semibold tracking-tight">
            ScoreControl
          </Link>
    
          <h1 className="mb-5 text-2xl font-normal">
            hello! we currently havent made a design page or a main page, so this is here temporarily! :D
          </h1>

          { user ? (
            <>
              <p> You are signed in! </p>
              <p className="text-sm"> useremail: {user.email}</p>
              <p className="text-sm"> username: {user.username ?? "Not set :("}</p>
            </>
          ) : (
            <>
              <p> You are not signed in!</p>
              <p className="text-sm"> sign in. now. the button is right there.</p>
            </>
          ) 
          }
         
          <div className="flex flex-col gap-4 items-center sm:flex-col">
            <div className="flex flex-col gap-4 gap-y-12 text-base font-medium sm:flex-row">
              { !user ? (<Link
                href="/login"
                className="rounded-lg bg-blue-600 px-6 py-3 text-white hover:bg-blue-700"
              >
                Log In
              </Link>) : (
                <LogoutButton />
              )}
            </div>
             <Link
          href="/landing"
          className="rounded-lg bg-blue-600 px-6 py-3 text-white hover:bg-blue-700">
            Landing Page
          </Link>
          </div>

          
           
          <footer className="mt-10 flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs text-[#59636e]">
            <a href="#" className="hover:text-[#0969da]">Terms</a>
            <a href="#" className="hover:text-[#0969da]">Privacy</a>
            <a href="#" className="hover:text-[#0969da]">Contact</a>
          </footer>
        </div>
    </SiteLayout>
  );
}
