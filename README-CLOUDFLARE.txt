EMMANUEL SMITH STEEL GLOBAL CONCEPT
CLOUDFLARE WORKERS + D1 + R2 PACKAGE

WHAT THIS PACKAGE DOES
- Keeps the existing steel supply and truck-hire website design and features.
- Removes the PHP/Firebase dependency.
- Uses Cloudflare Workers for the backend and admin authentication.
- Uses Cloudflare D1 to save the product catalogue, page content, prices, theme, WhatsApp number and image URLs.
- Uses Cloudflare R2 to store uploaded logos and product images.
- Makes published changes visible to all website visitors, not just the admin's phone.
- Keeps the admin password on the server (PBKDF2 hash); it is not embedded in the HTML.
- Includes an 8MB upload limit, allowed image MIME types, signed HttpOnly admin session cookie and login throttling.

IMPORTANT: THIS IS A CLOUDFLARE WORKERS PROJECT, NOT A STATIC-ONLY WEBSITE ZIP.
Do not upload only dist/index.html to Cloudflare Pages or Google Sites. The backend Worker, D1 database and R2 bucket are required for admin login, permanent uploads and publishing.

REQUIREMENTS
- A Cloudflare account.
- A computer with Node.js 20+ and npm for the easiest deployment. A phone alone is not a practical way to run Wrangler deployment commands.
- A domain can be connected after deployment; a workers.dev address can be used for initial testing.

DEPLOYMENT (RECOMMENDED: WRANGLER CLI)
1. Extract this ZIP on your computer.
2. Install Node.js 20 or newer.
3. Open a terminal in the extracted emmanuel-steel-cloudflare folder.
4. Run:
     npm install
     npx wrangler login
5. Create the D1 database:
     npx wrangler d1 create emmanuel-steel-db
   Cloudflare prints a database_id. Open wrangler.toml and replace:
     REPLACE_WITH_D1_DATABASE_ID
   with the exact database_id Cloudflare returned. Save the file.
6. Create the image bucket:
     npx wrangler r2 bucket create emmanuel-steel-images
7. Create two secrets. Choose your own strong admin password (at least 6 characters; preferably 12+ characters) and a separate random session secret (at least 32 random characters):
     npx wrangler secret put ADMIN_PIN
     npx wrangler secret put SESSION_SECRET
   The terminal asks you to enter each secret. Do not put these secrets in the HTML or share them.
8. Create the database tables:
     npx wrangler d1 migrations apply emmanuel-steel-db --remote
9. Deploy:
     npx wrangler deploy
10. Open the workers.dev URL shown by Cloudflare. Test the public catalogue, then open the Owner/Admin control and sign in using the ADMIN_PIN you set in step 7.
11. In Admin Studio, upload a test logo/product image, click Save & Publish, and open the site in a private/incognito browser to confirm the change is visible to visitors.

CONNECT A CUSTOM DOMAIN
After the first successful deploy, open Cloudflare Dashboard → Workers & Pages → emmanuel-smith-steel-global → Settings / Domains & Routes and add the domain or subdomain you want to use. Follow Cloudflare's DNS instructions. Keep HTTPS enabled.

UPDATING THE WEBSITE LATER
Edit dist/index.html or src/index.js, then run:
     npx wrangler deploy
The product catalogue and uploaded image files are stored in D1 and R2 and are not overwritten by a normal code deployment.

BACKUPS
- Back up D1 using Cloudflare D1 export or scheduled backup procedures.
- Back up the R2 bucket if the uploaded photos are important.
- Keep this project ZIP in a safe place.

LIMITATIONS / NOTES
- This project uses Cloudflare Workers, D1 and R2. It does not use PHP, Firebase, cPanel or Google Sites.
- R2 and D1 have Cloudflare plan limits and usage-based pricing/quotas. Check your account's current Cloudflare pricing before production use; do not assume unlimited free storage or requests.
- The website's existing public-facing forms continue to prepare WhatsApp messages; this package does not add an email inbox or payment processing.
- The existing WhatsApp contact number in the source is retained and can be edited in Admin Studio.
- Set your own strong admin password and session secret before deploying. Do not deploy without both secrets.
