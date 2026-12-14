@echo off
REM This script replaces all hardcoded API URLs with relative paths

cd /d "%~dp0frontend\src"

echo Fixing API URLs in all TypeScript/TSX files...

powershell -Command "(Get-Content 'CustomersTab.tsx') -replace 'const API_BASE_URL = \"http://localhost:3000/api\"', 'const API_BASE_URL = \"/api\"' | Set-Content 'CustomersTab.tsx'"
powershell -Command "(Get-Content 'DeliveryPortal.tsx') -replace 'const API_BASE_URL = \"http://localhost:3000/api\"', 'const API_BASE_URL = \"/api\"' | Set-Content 'DeliveryPortal.tsx'"
powershell -Command "(Get-Content 'ExpensesTab.tsx') -replace 'const API_BASE_URL = \"http://localhost:3000/api\"', 'const API_BASE_URL = \"/api\"' | Set-Content 'ExpensesTab.tsx'"
powershell -Command "(Get-Content 'InvoicesTab.tsx') -replace 'const API_BASE_URL = \"http://localhost:3000/api\"', 'const API_BASE_URL = \"/api\"' | Set-Content 'InvoicesTab.tsx'"
powershell -Command "(Get-Content 'OrdersTab.tsx') -replace 'const API_BASE_URL = \"http://localhost:3000/api\"', 'const API_BASE_URL = \"/api\"' | Set-Content 'OrdersTab.tsx'"
powershell -Command "(Get-Content 'ProductsTab.tsx') -replace 'const API_BASE_URL = \"http://localhost:3000/api\"', 'const API_BASE_URL = \"/api\"' | Set-Content 'ProductsTab.tsx'"
powershell -Command "(Get-Content 'QuotationsTab.tsx') -replace 'const API_BASE_URL = \"http://localhost:3000/api\"', 'const API_BASE_URL = \"/api\"' | Set-Content 'QuotationsTab.tsx'"
powershell -Command "(Get-Content 'StaffTab.tsx') -replace 'const API_BASE_URL = \"http://localhost:3000/api\"', 'const API_BASE_URL = \"/api\"' | Set-Content 'StaffTab.tsx'"
powershell -Command "(Get-Content 'TopBar.tsx') -replace 'const API_BASE_URL = \"http://localhost:3000/api\"', 'const API_BASE_URL = \"/api\"' | Set-Content 'TopBar.tsx'"
powershell -Command "(Get-Content 'WarrantyTab.tsx') -replace 'const API_BASE_URL = \"http://localhost:3000/api\"', 'const API_BASE_URL = \"/api\"' | Set-Content 'WarrantyTab.tsx'"
powershell -Command "(Get-Content 'WhatsAppTab.tsx') -replace 'const API_BASE_URL = \"http://localhost:3000/api\"', 'const API_BASE_URL = \"/api\"' | Set-Content 'WhatsAppTab.tsx'"

echo.
echo ✅ جميع الملفات تم إصلاحها! API URLs الآن تستخدم Relative paths
echo.
cd ..\..\
docker compose build frontend
docker compose restart frontend
echo.
echo ✅ تم تحديث صورة Frontend وإعادة تشغيلها
pause
