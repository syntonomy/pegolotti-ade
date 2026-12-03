# Pegolotti ADE review guide

This guide accompanies the exact package identified by the qualification evidence. It does not certify that a workflow has been executed. Complete private review access and attach the fictional review documents before sending the submission.

## Edition under review

- **Mac App Store**: sandboxed Lite edition, macOS 15 or later. Required runtimes are bundled. Updates come from the App Store. Grant folder access through the macOS picker. The direct-download profile is not automatically imported.
- **Microsoft Store**: Windows x64 desktop application, Windows 10 version 2004 / build 19041 or later according to the current manifest. It runs with the current user’s privileges. Updates come from Microsoft Store.

The business interface is primarily French. A supplier or assistant connection must not be presented as working unless it is actually configured.

## Local workflow with fictional records

1. Open Pegolotti with a fresh review profile. Check that the desktop responds and business modules are accessible. Empty initial lists are expected.
2. In **Factures** (Invoices), import the attached fictional PDF using the supplier specified for that example. Check the saved file and its status. PDF import and assistant analysis are separate steps.
3. Open **Catalogue** and **Magasin** (Restaurant products) after loading the supplied fictional dataset. Check references, units and documented price sources. Unknown values should remain identified as unknown.
4. In **Stocks**, save a fictional stock count and check its result. In **Trésorerie** (Treasury), enter demo available funds and a reserve. These values are manually declared; no bank connection is claimed.
5. In **Carte et recettes** (Menu and recipes), view or create the fictional menu and recipe. Incomplete costing must not be presented as complete costing.
6. Create a **Mission** and select an ordinary folder without a Git repository. Check file access. In the Mac Store edition, grant access through the system picker.
7. Complete the export specified in the qualification dataset and open the resulting file. The cash-register CSV report is a **simulation** report, not a certified fiscal cash-register output.
8. Quit and restart the app. Check record persistence and restored folder access. Test picker cancellation and a denied path in the Apple sandbox.

## Connected assistant and permissions

The Pegolotti Assistant uses a generative AI provider. A locally running agent process does not imply local model processing. This workflow requires Internet access and a compatible account. Provider terms or charges are separate from the application’s price.

Provide review credentials and login instructions directly in the Store’s private review fields. Do not use the restaurant owner’s account or documents. Do not place passwords in the repository, package, screenshots or logs.

1. Read the disclosure identifying where messages and context are sent before the first transmission. Refuse permission and verify that no request is sent.
2. Authorize the feature using the supplied demo access. Send a request limited to fictional information and verify a real response.
3. Check a business action that uses the required permission, its result and scope. Do not confirm a real order, purchase, email delivery or account change during review.
4. Revoke access and verify that affected requests stop or require authorization again. Separately inspect Google accounts, supplier portals, remote dictation and device pairing when available.
5. Use the available support path to report inappropriate AI content to the developer. Include only an anonymized excerpt and the necessary reproduction steps.

AI responses can be inaccurate. Users must verify content, amounts, quantities and actions.

## Store-specific checks

The Mac Store build does not expose a local interactive terminal, control of other apps, executable runtime downloads or external plugin installation. Windows retains its desktop capabilities; Apple sandbox restrictions are not applied by default. Both Store builds exclude the external maintenance installer and the direct distribution updater.

Windows qualification must cover protocols, file associations, background processes, external files and uninstall, followed by the Windows App Certification Kit. A successful CI build does not replace these checks.

## Support and privacy

- Support and reporting: https://pegolotti-assistance.pegolotti.chatgpt.site/support/
- Privacy: https://pegolotti-assistance.pegolotti.chatgpt.site/confidentialite/
- Public support contact: welcome@syntonomy.com

Personal review contact details are supplied separately to Apple or Microsoft.
