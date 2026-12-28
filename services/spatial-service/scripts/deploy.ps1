<#
  Build and deploy ONLY clinova-spatial-service. Never touches the `clinova` service.
  Nothing is changed unless you pass the matching switch. Run from services/spatial-service.

  Examples
    .\scripts\deploy.ps1 -Action check
    .\scripts\deploy.ps1 -Action build
    .\scripts\deploy.ps1 -Action deploy -FrontendOrigin https://clinova-501587788016.asia-south1.run.app
    .\scripts\deploy.ps1 -Action verify
    .\scripts\deploy.ps1 -Action rollback -Revision clinova-spatial-service-00001-abc
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet("check", "build", "deploy", "verify", "rollback", "local")][string]$Action,
  [string]$Project = "voyagehack-2",
  [string]$Region = "asia-south1",
  [string]$Service = "clinova-spatial-service",
  [string]$Repo = "clinova-images",
  [string]$Bucket = "$Project-clinova-spatial",
  [string]$RuntimeServiceAccount = "clinova-run-sa@$Project.iam.gserviceaccount.com",
  [string]$SecretName = "clinova-spatial-api-keys",
  [string]$FrontendOrigin = "",
  [string]$Revision = ""
)
$ErrorActionPreference = "Stop"
$P = "--project=$Project"
$Image = "$Region-docker.pkg.dev/$Project/$Repo/$Service"

function Show-Active {
  $active = (gcloud config get-value project 2>$null)
  Write-Host "gcloud active project: $active   target project: $Project (passed explicitly, config is not modified)"
}

switch ($Action) {
  "check" {
    Show-Active
    gcloud projects describe $Project --format="value(projectId,lifecycleState)"
    gcloud run services list $P --region=$Region --format="table(metadata.name,status.url)"
    gcloud firestore databases list $P --format="value(name,locationId,type)"
    gcloud artifacts repositories describe $Repo $P --location=$Region --format="value(name)"
    gcloud storage buckets describe "gs://$Bucket" $P --format="value(name,location)" 2>&1 | Out-String | Write-Host
    gcloud secrets describe $SecretName $P --format="value(name)" 2>&1 | Out-String | Write-Host
  }
  "build" {
    # Cloud Build, so no local Docker is required. Builds from this directory only.
    gcloud builds submit . $P --region=$Region --tag $Image
  }
  "local" {
    docker build -t "$Service`:local" .
    docker run --rm -p 8080:8080 -e NODE_ENV=development -e SPATIAL_DEV_AUTH=true "$Service`:local"
  }
  "deploy" {
    if (-not $FrontendOrigin) { throw "Pass -FrontendOrigin (the CLINOVA frontend URL used for CORS and mapping links)." }
    gcloud run deploy $Service $P --region=$Region --image $Image `
      --service-account=$RuntimeServiceAccount `
      --allow-unauthenticated `
      --max-instances=3 --min-instances=0 --cpu=1 --memory=512Mi `
      --set-env-vars="NODE_ENV=production,GOOGLE_CLOUD_PROJECT=$Project,FIREBASE_PROJECT_ID=$Project,FIREBASE_STORAGE_BUCKET=$Bucket,CLINOVA_ALLOWED_ORIGINS=$FrontendOrigin,CLINOVA_FRONTEND_BASE_URL=$FrontendOrigin" `
      --set-secrets="SPATIAL_API_KEYS=$SecretName`:latest"
  }
  "verify" {
    $url = (gcloud run services describe $Service $P --region=$Region --format="value(status.url)")
    Write-Host "URL: $url"
    Invoke-RestMethod "$url/health"
    Invoke-RestMethod "$url/ready"
    try { Invoke-RestMethod "$url/api/v1/hospitals/X/buildings" } catch { Write-Host "unauthenticated request correctly rejected: $($_.Exception.Response.StatusCode)" }
    Write-Host "For an authenticated check: `$h=@{Authorization='Bearer <key>'}; Invoke-RestMethod '$url/api/v1/hospitals/<hospitalId>/buildings' -Headers `$h"
  }
  "rollback" {
    if (-not $Revision) { gcloud run revisions list --service=$Service $P --region=$Region; throw "Pass -Revision <name> from the list above." }
    gcloud run services update-traffic $Service $P --region=$Region --to-revisions="$Revision=100"
  }
}
