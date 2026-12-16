import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import { useEffect, useState, useCallback } from "react"
import { useParams, Link, useNavigate } from "react-router";
import { Decom } from "../../backend/decom/decom"
import { Users } from "../../backend/users/Users";
import {
    Table,
    TableBody,
    TableCell,
    TableHeader,
    TableRow,
} from "../../components/ui/table"
import { Modal } from "../../components/ui/modal";
import { ProgressSpinner } from "primereact/progressspinner";
import Label from "../../components/form/Label";
import TextArea from "../../components/form/input/TextArea";
import JSZip, { loadAsync } from "jszip";
import { useDropzone } from "react-dropzone"
import Swal from "sweetalert2";
import { FilesHandler } from "../../backend/filesHandler/FilesHandler";
import { Calendar } from 'primereact/calendar';
import { addLocale } from "primereact/api";
import { Stock } from "../../backend/stock/Stock";
import { set } from "date-fns";
import { GestionTpe } from "../../backend/gestionTpe/GestionTpe";

addLocale('fr', {
    firstDayOfWeek: 1,
    dayNames: ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'],
    dayNamesShort: ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'],
    dayNamesMin: ['Di', 'Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa'],
    monthNames: ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'],
    monthNamesShort: ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc']
});

// Réouverture : possible depuis 'clos' et tous les statuts suivants, rôles cloture_decom (29) et super admin (39)
const STATUTS_APRES_CLOTURE = ['clos', 'transmis_decom_param', 'reception_decom_param', 'decom_en_reparation',
    'decom_repare', 'transmis_decom_repare', 'receptionne_decom_repare']
const ROLES_REOUVERTURE = [29, 39]

// Date + heure (colonne "Dernière modification" et historique de vérification)
const formatDateHeure = (date) => date
    ? new Date(date).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : ''

const LIBELLES_ETAPES = {
    livraison_param: 'Livraison param',
    lot_reparation: 'Lot de réparation',
    livraison_reparation: 'Livraison TPE réparés',
    demande_rebut: 'Demande de rebut',
}

export default function DecomDetails() {
    const decomData = new Decom()
    const userData = new Users()
    const stockData = new Stock()
    const { id: idDecom } = useParams()
    const userId = localStorage.getItem('id');
    const navigate = useNavigate()
    const filesData = new FilesHandler()
    const gestionTpeData = new GestionTpe()

    const [loadingData, setLoadingData] = useState(false)
    const [loadingCancel, setLoadingCancel] = useState(false)
    const [loadingReception, setLoadingReception] = useState(false)
    const [loadingVerification, setLoadingVerification] = useState(false)

    const [errorData, setErrorData] = useState('')

    const [dateDecom, setDateDecom] = useState('')
    const [statutDecom, setStatutDecom] = useState('')
    const [statutClass, setStatutClass] = useState('')

    const [isReg, setIsReg] = useState(false)
    const [isRemplacement, setIsRemplacement] = useState(false)
    const [enAttente, setEnAttente] = useState(false)

    const [isLivreur, setIsLivreur] = useState(false)
    const [isReceveur, setIsReceveur] = useState(false)
    const [isVerificateur, setIsVerificateur] = useState(false)
    const [isCloture, setIsCloture] = useState(false)
    const [isValidateur, setIsValidateur] = useState(false)

    const [listeDecom, setListeDecom] = useState([])
    const [quantiteDecom, setQuantiteDecom] = useState(0)

    const [commentaireDecom, setCommentaireDecom] = useState('')
    const [commentaireReception, setCommentaireReception] = useState('')
    const [commentaireVerification, setCommentaireVerification] = useState('')

    const [fileId, setFileId] = useState(null);
    const [decomFiles, setDecomFiles] = useState([])

    const [messageReception, setMessageReception] = useState('')
    const [messageReturn, setMessageReturn] = useState('')
    const [messageCloture, setMessageCloture] = useState('')

    const [isModalCancelOpen, setIsModalCancelOpen] = useState(false)
    const [isModalReturnOpen, setIsModalReturnOpen] = useState(false)
    const [isModalReceptionOpen, setIsModalReceptionOpen] = useState(false)
    const [isModalClotureOpen, setIsModalClotureOpen] = useState(false)

    const [checking, setChecking] = useState(false)
    const [listeChecking, setListeChecking] = useState([])

    const [pieces, setPieces] = useState([])

    const [dateRegul, setDateRegul] = useState(null)
    const [selectedDateReception, setSelectedDateReception] = useState(null)
    const [selectedDateCloture, setSelectedDateCloture] = useState(null)

    const [errorReception, setErrorReception] = useState('')

    const [loadingExtract, setLoadingExtract] = useState(false)

    const [livraisonParam, setLivraisonParam] = useState(false)
    const [livraisonRepare, setLivraisonRepare] = useState(false)

    const [isValideDecom, setIsValideDecom] = useState(false)
    const [listeValideDecom, setListeValideDecom] = useState([])
    const [quantiteValideDecom, setQuantiteValideDecom] = useState(0)

    // Transmission à la maintenance
    // Rôle autorisé à transmettre un décom validé à la maintenance
    const ROLE_TRANSMISSION = 'validation_decom'
    const [isTransmetteur, setIsTransmetteur] = useState(false)
    const [loadingTransmission, setLoadingTransmission] = useState(false)
    const [isModalTransmissionOpen, setIsModalTransmissionOpen] = useState(false)
    const [messageTransmission, setMessageTransmission] = useState('')
    const [selectedDateTransmission, setSelectedDateTransmission] = useState(null)
    const [errorTransmission, setErrorTransmission] = useState('')
    const [commentaireTransmission, setCommentaireTransmission] = useState('')
    const [dateValidation, setDateValidation] = useState(null)

    // Validation de la transmission par la maintenance
    const ROLE_VALIDATION_MAINTENANCE = 'verification_decom'
    const [isValidateurMaintenance, setIsValidateurMaintenance] = useState(false)

    // Diagnostic (fin de la vérification technique)
    const [isDiagnostiqueur, setIsDiagnostiqueur] = useState(false)
    const [isComplet, setIsComplet] = useState(false)

    // Livraison des TPE à paramétrer (après clôture) : rôle verification_decom (25)
    const [isLivreurParam, setIsLivreurParam] = useState(false)
    const [nbParamRestants, setNbParamRestants] = useState(0)
    const [livraisonsParam, setLivraisonsParam] = useState([])

    // Réparation des TPE a_reparer par lots : rôles maintenance (25) ou réparation (35)
    const ROLES_REPARATION_IDS = [25, 35]
    const [isReparateur, setIsReparateur] = useState(false)
    const [nbAReparerRestants, setNbAReparerRestants] = useState(0)
    const [lotsReparation, setLotsReparation] = useState([])
    const [loadingDiagnostic, setLoadingDiagnostic] = useState(false)
    const [isModalDiagnosticOpen, setIsModalDiagnosticOpen] = useState(false)
    const [isModalCancelDiagnosticOpen, setIsModalCancelDiagnosticOpen] = useState(false)
    const [messageDiagnostic, setMessageDiagnostic] = useState('')
    const [messageCancelDiagnostic, setMessageCancelDiagnostic] = useState('')
    const [errorCancelDiagnostic, setErrorCancelDiagnostic] = useState('')
    const [commentaireDiagnostic, setCommentaireDiagnostic] = useState('')
    const [titreDiagnostic, setTitreDiagnostic] = useState('')

    // Réouverture d'un décom clôturé
    const [isReouvreur, setIsReouvreur] = useState(false)
    const [nbClotures, setNbClotures] = useState(0)
    const [historiqueClotures, setHistoriqueClotures] = useState([])
    const [isModalReouvertureOpen, setIsModalReouvertureOpen] = useState(false)
    const [loadingCorrection, setLoadingCorrection] = useState(false)
    const [tpesCorrection, setTpesCorrection] = useState([])
    const [snACorriger, setSnACorriger] = useState([])
    const [motifReouverture, setMotifReouverture] = useState('')
    const [errorReouverture, setErrorReouverture] = useState('')
    const [loadingReouverture, setLoadingReouverture] = useState(false)

    // Historique de la vérification technique (qui a modifié quel TPE)
    const [historiqueVerification, setHistoriqueVerification] = useState(null)
    const [snHistorique, setSnHistorique] = useState(null)
    const [isModalHistoriqueOpen, setIsModalHistoriqueOpen] = useState(false)
    const [loadingHistorique, setLoadingHistorique] = useState(false)
    const [commentaireValidationMaintenance, setCommentaireValidationMaintenance] = useState('')

    const formatDate = (date) => {
        const d = new Date(date);
        return d.toLocaleDateString('fr-FR'); // or use any locale you want
    };

    useEffect(() => {
        const fetchData = async () => {
            try {
                setLoadingData(true)
                const decom = await decomData.getOneDecom(idDecom)
                const decomForm = decom.forms

                if (decomForm.is_deleted) {
                    Swal.fire({
                        title: "Décommissionnement annulé",
                        text: "Ce décom a été annulé.",
                        icon: "warning",
                        confirmButtonColor: "#3085d6",
                        confirmButtonText: "OK"
                    });
                    navigate('/tous-les-decommissionnements')
                    return;
                }

                const listeDecom = JSON.parse(decom.liste_decom)
                setListeDecom(listeDecom)
                setQuantiteDecom(listeDecom.length)

                const statut = decom.statut
                let statutClass = ''
                const dateDecom = formatDate(decomForm.last_modified_at)
                setDateDecom(dateDecom)

                setIsRemplacement(Boolean(decom.is_remplacement))

                const regularisation = decomForm.is_reg
                if (regularisation) {
                    setIsReg(true)
                    setDateRegul(decomForm.last_modified_at)
                }

                const rolesData = await userData.getUserRoles(userId)
                const nomRoles = rolesData.roles.map((item) => {
                    return item.nom_role
                })
                const idRoles = rolesData.roles.map((item) => item.id_role)

                const indexReception = decom.reception_decom.length - 1
                const reception = decom.reception_decom[indexReception]

                const indexVerification = decom.retour_decom.length - 1
                const verification = decom.retour_decom[indexVerification]

                // Dernière validation enregistrée (on filtre d'abord par type, puis on prend la dernière)
                const validationDecom = decom.reception_decom.filter((item) => item.type === 'validation').at(-1)
                // Dernière transmission à la maintenance enregistrée
                const transmissionDecom = decom.reception_decom.filter((item) => item.type === 'transmission_maintenance').at(-1)
                // Dernière validation par la maintenance enregistrée
                const validationMaintenance = decom.reception_decom.filter((item) => item.type === 'validation_maintenance').at(-1)

                if (statut == 'en_cours') {
                    setStatutDecom('soumis_decom')
                    setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 px-1 bg-warning-100 text-warning-300')
                    if (nomRoles.includes('decom')) {
                        setIsLivreur(true)
                    }
                    if (nomRoles.includes('reception_decom')) {
                        setIsReceveur(true)
                    }
                } else if (statut == 'recu' && reception && reception.type == 'reception') {
                    setStatutDecom('recupere_decom')
                    setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 px-1 bg-blue-100 text-blue-300')

                    if (nomRoles.includes('validation_decom')) {
                        setIsValidateur(true)
                    }
                    // if (nomRoles.includes('cloture_decom')) {
                    //     setIsCloture(true)
                    // }
                    // setChecking(true)
                } else if (statut == 'retourne' && reception && reception.type == 'retour') {
                    setStatutDecom('retourné')
                    setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 px-1 bg-red-100 text-red-300')
                    if (nomRoles.includes('decom')) {
                        setIsLivreur(true)
                    }
                } else if (statut == 'valide_decom' && validationDecom) {
                    setStatutDecom('valide_decom')
                    setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 px-1 bg-green-100 text-green-400')
                    console.log('Validation de la liste de décom: ', validationDecom)
                    setIsValideDecom(true)
                    const listeValidee = JSON.parse(validationDecom?.liste_decom)
                    setListeValideDecom(listeValidee)
                    const quantiteValidee = listeValidee.length
                    setQuantiteValideDecom(quantiteValidee)
                    setDateValidation(validationDecom.forms?.last_modified_at)
                    if (nomRoles.includes(ROLE_TRANSMISSION)) {
                        setIsTransmetteur(true)
                    }
                } else if (statut == 'transmis_decom') {
                    setStatutDecom('transmis_decom_maintenance')
                    setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 px-1 bg-orange-100 text-orange-400')
                    // On garde l'affichage de la liste validée (TPE non retenus grisés)
                    const source = transmissionDecom || validationDecom
                    if (source?.liste_decom) {
                        setIsValideDecom(true)
                        const listeTransmise = JSON.parse(source.liste_decom)
                        setListeValideDecom(listeTransmise)
                        setQuantiteValideDecom(listeTransmise.length)
                    }
                    if (nomRoles.includes(ROLE_VALIDATION_MAINTENANCE)) {
                        setIsValidateurMaintenance(true)
                    }
                } else if (statut == 'verification') {
                    setStatutDecom('verification')
                    setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 px-1 bg-blue-200 text-blue-600')
                    // Les TPE non reçus par la maintenance apparaissent grisés et barrés
                    const source = validationMaintenance || transmissionDecom || validationDecom
                    if (source?.liste_decom) {
                        setIsValideDecom(true)
                        const listeRecue = JSON.parse(source.liste_decom)
                        setListeValideDecom(listeRecue)
                        setQuantiteValideDecom(listeRecue.length)
                    }
                    // Vérification technique et confirmation du diagnostic : réservées au rôle verification_decom
                    if (nomRoles.includes(ROLE_VALIDATION_MAINTENANCE)) {
                        setIsVerificateur(true)
                    }
                    setChecking(true)
                } else if (statut == 'complet') {
                    // Diagnostic confirmé : plus de vérification possible, la clôture est ouverte
                    setStatutDecom('complet')
                    setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 px-1 bg-green-200 text-green-700')
                    setIsComplet(true)
                    if (nomRoles.includes('cloture_decom')) {
                        setIsCloture(true)
                    }
                    // Annulation du diagnostic : réservée au rôle verification_decom
                    if (nomRoles.includes(ROLE_VALIDATION_MAINTENANCE)) {
                        setIsDiagnostiqueur(true)
                    }
                    setChecking(true)
                } else if (statut == 'clos' && verification && verification.type == 'cloture') {
                    setStatutDecom('clos')
                    setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 px-2 bg-gray-100 text-gray-400')
                    setChecking(true)
                    if (nomRoles.includes(ROLE_VALIDATION_MAINTENANCE)) {
                        setIsLivreurParam(true)
                    }
                    // Réparation possible depuis 'clos' uniquement s'il n'y a pas de TPE à paramétrer (vérifié plus bas)
                    if (idRoles.some((r) => ROLES_REPARATION_IDS.includes(r))) {
                        setIsReparateur(true)
                    }
                } else if (statut == 'transmis_decom_param') {
                    setStatutDecom('transmis_decom_param')
                    setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 px-2 bg-orange-100 text-orange-500')
                    setChecking(true)
                } else if (statut == 'reception_decom_param') {
                    setStatutDecom('reception_decom_param')
                    setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 px-2 bg-blue-200 text-blue-700')
                    setChecking(true)
                    if (idRoles.some((r) => ROLES_REPARATION_IDS.includes(r))) {
                        setIsReparateur(true)
                    }
                } else if (statut == 'decom_en_reparation') {
                    setStatutDecom('decom_en_reparation')
                    setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 px-2 bg-warning-100 text-warning-400')
                    setChecking(true)
                    // Les TPE refusés à la validation peuvent être remis en réparation
                    if (idRoles.some((r) => ROLES_REPARATION_IDS.includes(r))) {
                        setIsReparateur(true)
                    }
                } else if (statut == 'decom_repare') {
                    setStatutDecom('decom_repare')
                    setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 px-2 bg-green-100 text-green-600')
                    setChecking(true)
                } else if (statut == 'transmis_decom_repare') {
                    setStatutDecom('transmis_decom_repare')
                    setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 px-2 bg-orange-100 text-orange-500')
                    setChecking(true)
                } else if (statut == 'receptionne_decom_repare') {
                    setStatutDecom('receptionne_decom_repare')
                    setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 px-2 bg-gray-200 text-gray-600')
                    setChecking(true)
                }

                // Réouverture (rôles 29 / 39) et historique des clôtures
                setNbClotures(decom.nb_clotures || 0)
                if (STATUTS_APRES_CLOTURE.includes(statut) && idRoles.some((r) => ROLES_REOUVERTURE.includes(r))) {
                    setIsReouvreur(true)
                }
                setHistoriqueClotures((decom.retour_decom || []).filter((item) => item.type === 'cloture' || item.type === 'reouverture'))

                // Livraisons des TPE à paramétrer liées à ce décom
                const livraisonsParamDecom = (decom.livraison_param_decom || []).filter((l) => !l.forms?.is_deleted)
                setLivraisonsParam(livraisonsParamDecom)

                // Lots de réparation liés à ce décom
                const lotsReparationDecom = (decom.reparation_tpe || []).filter((l) => !l.forms?.is_deleted)
                setLotsReparation(lotsReparationDecom)

                // if (statut == 'recu' || statut == 'clos') {
                //     const listeSn = await decomData.getSnDecom(idDecom)
                //     setListeDecom(listeSn)
                //     console.log('Liste SN: ', listeSn)
                //     const listeChecking = listeSn.filter((item) => {
                //         return item.statut == 'checking'
                //     })
                //     setListeChecking(listeChecking)

                //     if (nomRoles.includes('reparation')) {
                //         if (statut == 'clos') {
                //             const serialStatus = await Promise.all(
                //                 listeSn.map(async (item) => {
                //                     const serial = item.serial_number
                //                     const tpeData = await gestionTpeData.getTpeInfos(serial)
                //                     return {
                //                         serial,
                //                         statut: tpeData.statut_tpe.statut,
                //                     }
                //                 })
                //             )

                //             const listeParam = serialStatus.filter((item) => {
                //                 return item.statut == 'param_maintenance'
                //             })
                //             const listeReparation = serialStatus.filter((item) => {
                //                 return item.statut == 'a_reparer'
                //             })

                //             if (listeParam.length > 0) {
                //                 setLivraisonParam(true)
                //             }
                //             if (listeReparation.length > 0) {
                //                 setLivraisonRepare(true)
                //             }
                //         }   
                //     }
                // }

                // En vérification et après clôture, le tableau affiche les TPE vérifiés (sn_decom)
                if (['verification', 'complet', 'clos', 'transmis_decom_param', 'reception_decom_param',
                    'decom_en_reparation', 'decom_repare', 'transmis_decom_repare', 'receptionne_decom_repare'].includes(statut)) {
                    const listeSn = await decomData.getSnDecom(idDecom)
                    const listeSnActifs = listeSn.filter((item) => !item.is_deleted)
                    setListeDecom(listeSnActifs)
                    setListeChecking(listeSnActifs.filter((item) => item.statut == 'checking'))
                    console.log('Liste SN: ', listeSnActifs)

                    // TPE à paramétrer pas encore présents dans une livraison param (non annulée)
                    const snLivres = new Set()
                    livraisonsParamDecom
                        .filter((l) => l.statut != 'annule')
                        .forEach((l) => JSON.parse(l.liste_sn || '[]').forEach((item) => snLivres.add(String(item.sn))))
                    const restants = listeSnActifs.filter((item) => item.statut == 'parametrage' && !snLivres.has(String(item.serial_number)))
                    setNbParamRestants(restants.length)

                    // TPE à réparer pas encore couverts par un lot (en réparation ou validé)
                    const snCouverts = new Set()
                    lotsReparationDecom
                        .filter((l) => l.statut != 'annule')
                        .forEach((l) => {
                            if (l.statut == 'en_reparation') {
                                JSON.parse(l.liste_sn || '[]').forEach((item) => snCouverts.add(String(item.sn)))
                            }
                            const validation = (l.validation_reparation_tpe || []).at(-1)
                            if (validation) {
                                JSON.parse(validation.liste_sn || '[]').forEach((item) => snCouverts.add(String(item.sn)))
                            }
                        })
                    const aReparerRestants = listeSnActifs.filter((item) => item.statut == 'a_reparer' && !snCouverts.has(String(item.serial_number)))
                    // La livraison des TPE à paramétrer passe en premier : depuis 'clos', pas de réparation s'il y a des TPE param
                    const aDesTpeParam = listeSnActifs.some((item) => item.statut == 'parametrage')
                    setNbAReparerRestants(statut == 'clos' && aDesTpeParam ? 0 : aReparerRestants.length)
                }

                const allItems = await stockData.getAllItems()
                const items = allItems.filter((item) => {
                    return item.is_deleted == false && item.type != 'TERMINAL'
                })
                setPieces(items)

                setCommentaireDecom(decomForm.commentaire)
                // La ligne de transmission n'est pas une réception : on prend la dernière ligne hors transmission
                const derniereReception = decom.reception_decom.filter((item) => item.type !== 'transmission_maintenance' && item.type !== 'validation_maintenance').at(-1)
                setCommentaireReception(derniereReception?.forms.commentaire)
                setCommentaireTransmission(transmissionDecom?.forms.commentaire)
                setCommentaireValidationMaintenance(validationMaintenance?.forms.commentaire)
                // Commentaire de la dernière vérification technique (hors confirmation / annulation de diagnostic)
                const derniereVerification = decom.retour_decom.filter((item) => item.type === 'verification').at(-1)
                setCommentaireVerification(derniereVerification?.forms.commentaire)
                // Dernier événement de diagnostic : confirmation ou annulation
                const dernierDiagnostic = decom.retour_decom
                    .filter((item) => item.type === 'confirmation_diagnostic' || item.type === 'annulation_diagnostic')
                    .at(-1)
                if (dernierDiagnostic) {
                    setTitreDiagnostic(dernierDiagnostic.type === 'confirmation_diagnostic' ? 'Commentaire diagnostic' : 'Motif annulation diagnostic')
                    setCommentaireDiagnostic(dernierDiagnostic.forms?.commentaire)
                }


                const allFiles = await filesData.getAllFormFiles(decomForm.id)
                const dFiles = allFiles.filter((item) => {
                    return item.role == 'livreur'
                })
                setDecomFiles(dFiles)

            } catch (error) {
                setErrorData('Erreur de données !')
                console.log('Erreur de données: ', error)
            } finally {
                setLoadingData(false)
            }
        }
        fetchData()
    }, [])

    const handleCancelDecom = async () => {
        setIsModalCancelOpen(false)
        try {
            setLoadingCancel(true)
            const payload = {
                userId,
            }
            const id = idDecom
            await decomData.cancelDecom(id, payload)
            Swal.fire({
                title: "Succès",
                text: "Décommissionnement annulé avec succès !",
                icon: "success"
            })
            navigate('/tous-les-decommissionnements')
        } catch (error) {
            console.log("Erreur d'annulation : ", error)
            Swal.fire({
                title: "Attention",
                text: "Une erreur est survenue lors de l'annulation !",
                icon: "warning"
            })
            navigate('/tous-les-decommissionnements')
        } finally {
            setLoadingCancel(false)
        }
    }

    const handleValidationListeDecom = async () => {

    }

    const handleReceptionDecom = async () => {
        if (isReg) {
            if (!selectedDateReception) {
                setErrorReception('Veuillez sélectionner une date de réception pour cette régularisation.')
                return
            }
        }
        setIsModalReceptionOpen(false)
        try {
            setLoadingReception(true)
            setErrorReception('')
            let payload = {}
            if (isReg && selectedDateReception) {
                payload = {
                    userId,
                    commentaire: messageReception,
                    date_reception: selectedDateReception ? selectedDateReception.toISOString() : null,
                }
            } else {
                payload = {
                    userId,
                    commentaire: messageReception,
                }
            }
            const id = idDecom

            await decomData.receptionDecom(id, payload)

            Swal.fire({
                title: "Succès",
                text: "Réception enregistrée avec succès !",
                icon: "success"
            })
            navigate('/tous-les-decommissionnements')
        } catch (error) {
            console.log("Erreur de la réception : ", error)
            Swal.fire({
                title: "Attention",
                text: "Une erreur est survenue lors de la réception !",
                icon: "warning"
            })
            navigate('/tous-les-decommissionnements')
        } finally {
            setLoadingReception(false)
        }
    }

    const handleTransmissionMaintenance = async () => {
        if (isReg && !selectedDateTransmission) {
            setErrorTransmission('Veuillez sélectionner une date de transmission pour cette régularisation.')
            return
        }
        setIsModalTransmissionOpen(false)
        try {
            setLoadingTransmission(true)
            setErrorTransmission('')
            const payload = {
                userId,
                commentaire: messageTransmission,
            }
            if (isReg && selectedDateTransmission) {
                payload.date_transmission = selectedDateTransmission.toISOString()
            }

            await decomData.transmisDecomMaintenance(idDecom, payload)

            Swal.fire({
                title: "Succès",
                text: "Décom transmis à la maintenance avec succès !",
                icon: "success"
            })
            navigate('/tous-les-decommissionnements')
        } catch (error) {
            console.log("Erreur de la transmission : ", error)
            Swal.fire({
                title: "Attention",
                text: error?.message || "Une erreur est survenue lors de la transmission à la maintenance !",
                icon: "warning"
            })
        } finally {
            setLoadingTransmission(false)
        }
    }

    const handleReturn = async () => {
        setIsModalReturnOpen(false)
        try {
            setLoadingReception(true)
            const payload = {
                userId,
                commentaire: messageReturn,
            }
            const id = idDecom

            await decomData.returnDecom(id, payload)

            Swal.fire({
                title: "Succès",
                text: "Retour enregistrée avec succès !",
                icon: "success"
            })
            navigate('/tous-les-decommissionnements')
        } catch (error) {
            console.log("Erreur de la réception : ", error)
            Swal.fire({
                title: "Attention",
                text: "Une erreur est survenue lors de la réception !",
                icon: "warning"
            })
            navigate('/tous-les-decommissionnements')
        } finally {
            setLoadingReception(false)
        }
    }

    const handleClotureDecom = async () => {
        setIsModalClotureOpen(false)
        // console.log("Liste checking avant cloture: ", listeDecom)
        try {
            setLoadingVerification(true)
            const payload = {
                userId,
                commentaire: messageCloture,
                listeDecom,
                isReg,
            }
            const id = idDecom

            const reponse = await decomData.clotureDecom(id, payload)

            Swal.fire({
                title: "Succès",
                text: reponse?.message || "Décom clôturé avec succès !",
                icon: "success"
            })
            navigate('/tous-les-decommissionnements')
        } catch (error) {
            console.log("Erreur de la réception : ", error)
            Swal.fire({
                title: "Attention",
                text: error?.message || "Une erreur est survenue lors de la clôture !",
                icon: "warning"
            })
            navigate('/tous-les-decommissionnements')
        } finally {
            setLoadingVerification(false)
        }
    }

    const handleConfirmDiagnostic = async () => {
        setIsModalDiagnosticOpen(false)
        try {
            setLoadingDiagnostic(true)
            await decomData.confirmDiagnosticDecom(idDecom, {
                userId,
                commentaire: messageDiagnostic,
            })
            Swal.fire({
                title: "Succès",
                text: "Diagnostic confirmé : le décom peut maintenant être clôturé.",
                icon: "success"
            })
            navigate('/tous-les-decommissionnements')
        } catch (error) {
            console.log("Erreur de confirmation du diagnostic : ", error)
            Swal.fire({
                title: "Attention",
                text: error?.message || "Une erreur est survenue lors de la confirmation du diagnostic !",
                icon: "warning"
            })
        } finally {
            setLoadingDiagnostic(false)
        }
    }

    const handleCancelDiagnostic = async () => {
        if (!messageCancelDiagnostic?.trim()) {
            setErrorCancelDiagnostic("Veuillez indiquer le motif de l'annulation.")
            return
        }
        setIsModalCancelDiagnosticOpen(false)
        try {
            setLoadingDiagnostic(true)
            setErrorCancelDiagnostic('')
            await decomData.cancelDiagnosticDecom(idDecom, {
                userId,
                commentaire: messageCancelDiagnostic,
            })
            Swal.fire({
                title: "Succès",
                text: "Diagnostic annulé : le décom est de nouveau en vérification.",
                icon: "success"
            })
            navigate('/tous-les-decommissionnements')
        } catch (error) {
            console.log("Erreur d'annulation du diagnostic : ", error)
            Swal.fire({
                title: "Attention",
                text: error?.message || "Une erreur est survenue lors de l'annulation du diagnostic !",
                icon: "warning"
            })
        } finally {
            setLoadingDiagnostic(false)
        }
    }

    const ouvrirReouverture = async () => {
        setErrorReouverture('')
        setMotifReouverture('')
        setSnACorriger([])
        setTpesCorrection([])
        setIsModalReouvertureOpen(true)
        try {
            setLoadingCorrection(true)
            const data = await decomData.getCorrectionDecom(idDecom)
            setTpesCorrection(data?.tpes || [])
        } catch (error) {
            setErrorReouverture(error?.message || "Impossible de charger les TPE du décom.")
        } finally {
            setLoadingCorrection(false)
        }
    }

    const ouvrirHistorique = async (sn) => {
        setSnHistorique(sn)
        setIsModalHistoriqueOpen(true)
        if (historiqueVerification) return
        try {
            setLoadingHistorique(true)
            const data = await decomData.getHistoriqueVerificationDecom(idDecom)
            setHistoriqueVerification(data || [])
        } catch (error) {
            console.log("Erreur historique de vérification : ", error)
            setHistoriqueVerification([])
        } finally {
            setLoadingHistorique(false)
        }
    }

    // Noms des pièces d'une liste JSON d'ids
    const nomsPieces = (valeur) => {
        let ids = []
        try { ids = JSON.parse(valeur || '[]') } catch (e) { ids = [] }
        if (!Array.isArray(ids) || ids.length === 0) return '—'
        return ids.map((pid) => pieces.find((p) => p.id_piece == parseInt(pid))?.nom_piece || `#${pid}`).join(', ')
    }
    const libelleStatut = (statut) => statut == 'rebus' ? 'rebut' : (statut || '—')

    const toggleSnACorriger = (sn) => {
        setSnACorriger((prev) => prev.includes(sn) ? prev.filter((s) => s !== sn) : [...prev, sn])
    }

    const handleReouverture = async () => {
        if (!motifReouverture?.trim()) {
            setErrorReouverture("Veuillez indiquer le motif de la réouverture.")
            return
        }
        if (snACorriger.length === 0) {
            setErrorReouverture("Sélectionnez au moins un TPE à corriger.")
            return
        }
        try {
            setLoadingReouverture(true)
            setErrorReouverture('')
            await decomData.reouvrirDecom(idDecom, {
                userId,
                commentaire: motifReouverture,
                listeSn: snACorriger,
            })
            setIsModalReouvertureOpen(false)
            Swal.fire({
                title: "Succès",
                text: "Décom rouvert : il est de nouveau en vérification technique.",
                icon: "success"
            })
            navigate('/tous-les-decommissionnements')
        } catch (error) {
            console.log("Erreur de réouverture : ", error)
            setErrorReouverture(error?.message || "Une erreur est survenue lors de la réouverture !")
        } finally {
            setLoadingReouverture(false)
        }
    }

    // Etapes non clôturées touchées par les TPE sélectionnés (dédoublonnées)
    const etapesImpactees = (() => {
        const vues = new Map()
        tpesCorrection
            .filter((t) => snACorriger.includes(t.serial_number))
            .forEach((t) => (t.etapes || []).forEach((e) => vues.set(`${e.type}-${e.id}`, e)))
        return [...vues.values()]
    })()

    const handleExtractXLSX = async () => {
        try {
            setLoadingExtract(true);

            const response = await decomData.exportOneDecomToExcel(idDecom);

            const url = window.URL.createObjectURL(
                new Blob([response.data])
            );

            const a = document.createElement("a");
            a.href = url;
            a.download = `decom_${idDecom}.xlsx`;

            document.body.appendChild(a);
            a.click();

            a.remove();
            window.URL.revokeObjectURL(url);

        } catch (error) {
            console.log(error);

            Swal.fire({
                title: "Attention",
                text: "Une erreur s'est produite lors du téléchargement",
                icon: "warning"
            });

        } finally {
            setLoadingExtract(false);
        }
    };

    // S/N des TPE retenus lors de la validation du décom
    const snValides = new Set(listeValideDecom.map((item) => item.terminalSN))

    const totalRebut = listeDecom.filter((item) => { return item.statut == 'rebut' || item.statut == 'rebus' }).length
    const totalParam = listeDecom.filter((item) => { return item.statut == 'parametrage' }).length
    const totalRepar = listeDecom.filter((item) => { return item.statut == 'a_reparer' }).length

    const totals = {
        rebut: totalRebut,
        param: totalParam,
        a_reparer: totalRepar,
    }

    return (
        <>
            <PageBreadcrumb pageTitle={`Détails décom ${idDecom}`} />
            <div>
                {loadingData ? (
                    <>
                        <div className="flex justify-center items-center h-full">
                            <span>Loading..</span>
                        </div>
                    </>
                ) : (
                    <>
                        {errorData ? (
                            <>
                                <div>
                                    <div className="flex justify-center items-center">
                                        <div className="p-3 border rounded border-red-600">
                                            <span className="text-red-600 text-sm font-semibold">{errorData}</span>
                                        </div>
                                    </div>
                                </div>
                            </>
                        ) : (
                            <>
                                <div>
                                    <div className="space-y-5">
                                        {/* En tête de page avec les différents statuts et les options */}
                                        <div className="grid grid-cols-2 justify-between items-center">
                                            <div className="space-y-2">
                                                {isReg ? (
                                                    <>
                                                        <div>
                                                            <div className="">
                                                                <span className="border p-1.5 border-red-800 text-red-800 text-xs font-light">Régularisation</span>
                                                            </div>
                                                        </div>
                                                    </>
                                                ) : (
                                                    <></>
                                                )}
                                                {isRemplacement ? (
                                                    <div>
                                                        <span className="border p-1.5 border-blue-800 text-blue-800 text-xs font-light">Remplacement</span>
                                                    </div>
                                                ) : (
                                                    <></>
                                                )}
                                                <div>
                                                    <span className="text-sm">{`Décom du ${dateDecom}`}</span>
                                                </div>
                                                <div className=''>
                                                    <span className={statutClass}>
                                                        {statutDecom}
                                                    </span>
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-2">
                                                <div className='col-start-2 space-y-0.5'>
                                                    {isLivreur ? (
                                                        <>
                                                            <div>
                                                                {loadingCancel ? (
                                                                    <>
                                                                        <div className='text-center'>
                                                                            <span className=''>
                                                                                <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                                                                            </span>
                                                                        </div>
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <div className="space-y-0.5">
                                                                            <Link to={`/modifier-decom/${idDecom}`} className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'>
                                                                                <span className='mr-4'><i className="pi pi-pen-to-square"></i></span>
                                                                                <span className='text-sm text-gray-700 font-medium'>Modifier la liste</span>
                                                                            </Link>
                                                                            <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200 mt-1'
                                                                                onClick={() => {
                                                                                    setIsModalCancelOpen(true)
                                                                                }}
                                                                            >
                                                                                <span className='mr-4'><i className="pi pi-times-circle"></i></span>
                                                                                <span className='text-sm text-gray-700 font-medium'>Annuler la demande</span>
                                                                            </button>
                                                                        </div>
                                                                    </>
                                                                )}
                                                            </div>
                                                        </>
                                                    ) : (
                                                        <></>
                                                    )}
                                                    {isReceveur ? (
                                                        <>
                                                            <div>
                                                                {loadingReception ? (
                                                                    <>
                                                                        <div className='text-center'>
                                                                            <span className=''>
                                                                                <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                                                                            </span>
                                                                        </div>
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <div className="space-y-0.5">
                                                                            <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200 mt-1'
                                                                                onClick={() => {
                                                                                    setIsModalReceptionOpen(true)
                                                                                }}
                                                                            >
                                                                                <span className='mr-4'><i className="pi pi-check-circle"></i></span>
                                                                                <span className='text-sm text-gray-700 font-medium'>Confirmer réception</span>
                                                                            </button>
                                                                            <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200 mt-1'
                                                                                onClick={() => {
                                                                                    setIsModalReturnOpen(true)
                                                                                }}
                                                                            >
                                                                                <span className='mr-4'><i className="pi pi-ban"></i></span>
                                                                                <span className='text-sm text-gray-700 font-medium'>Retourner décom</span>
                                                                            </button>
                                                                        </div>
                                                                    </>
                                                                )}
                                                            </div>
                                                        </>
                                                    ) : (
                                                        <></>
                                                    )}
                                                    {isValidateur ? (
                                                        <>
                                                            <div>
                                                                {loadingReception ? (
                                                                    <>
                                                                        <div className='text-center'>
                                                                            <span className=''>
                                                                                <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                                                                            </span>
                                                                        </div>
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <div className="space-y-0.5">
                                                                            <Link to={`/validation-decom/${idDecom}`} className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'>
                                                                                <span className='mr-4'><i className="pi pi-check-circle"></i></span>
                                                                                <span className='text-sm text-gray-700 font-medium'>Valider liste</span>
                                                                            </Link>
                                                                            <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200 mt-1'
                                                                                onClick={() => {
                                                                                    setIsModalReturnOpen(true)
                                                                                }}
                                                                            >
                                                                                <span className='mr-4'><i className="pi pi-ban"></i></span>
                                                                                <span className='text-sm text-gray-700 font-medium'>Retourner décom</span>
                                                                            </button>
                                                                        </div>
                                                                    </>
                                                                )}
                                                            </div>
                                                        </>
                                                    ) : (
                                                        <></>
                                                    )}
                                                    {isTransmetteur ? (
                                                        <>
                                                            <div>
                                                                {loadingTransmission ? (
                                                                    <>
                                                                        <div className='text-center'>
                                                                            <span className=''>
                                                                                <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                                                                            </span>
                                                                        </div>
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <div className="space-y-0.5">
                                                                            <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200 mt-1'
                                                                                onClick={() => {
                                                                                    setErrorTransmission('')
                                                                                    setIsModalTransmissionOpen(true)
                                                                                }}
                                                                            >
                                                                                <span className='mr-4'><i className="pi pi-send"></i></span>
                                                                                <span className='text-sm text-gray-700 font-medium'>Transmettre à la maintenance</span>
                                                                            </button>
                                                                        </div>
                                                                    </>
                                                                )}
                                                            </div>
                                                        </>
                                                    ) : (
                                                        <></>
                                                    )}
                                                    {isValidateurMaintenance ? (
                                                        <>
                                                            <div className="space-y-0.5">
                                                                <Link to={`/validation-transmission-decom/${idDecom}`} className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200 mt-1'>
                                                                    <span className='mr-4'><i className="pi pi-check-square"></i></span>
                                                                    <span className='text-sm text-gray-700 font-medium'>Valider réception maintenance</span>
                                                                </Link>
                                                            </div>
                                                        </>
                                                    ) : (
                                                        <></>
                                                    )}
                                                    {isVerificateur ? (
                                                        <>
                                                            {loadingVerification ? (
                                                                <>
                                                                    <div className='text-center'>
                                                                        <span className=''>
                                                                            <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                                                                        </span>
                                                                    </div>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <div>
                                                                        {isReg ? (
                                                                            <>
                                                                                <div className="space-y-0.5">
                                                                                    <Link to={`/reg-verification-decom/${idDecom}`} className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'>
                                                                                        <span className='mr-4'><i className="pi pi-clipboard"></i></span>
                                                                                        <span className='text-sm text-gray-700 font-medium'>Vérification technique</span>
                                                                                    </Link>
                                                                                </div>
                                                                            </>
                                                                        ) : (
                                                                            <>
                                                                                <div className="space-y-0.5">
                                                                                    <Link to={`/verification-decom/${idDecom}`} className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'>
                                                                                        <span className='mr-4'><i className="pi pi-clipboard"></i></span>
                                                                                        <span className='text-sm text-gray-700 font-medium'>Vérification technique</span>
                                                                                    </Link>
                                                                                </div>
                                                                            </>
                                                                        )}
                                                                        {listeDecom.length > 0 && listeChecking.length == 0 ? (
                                                                            <>
                                                                                {loadingDiagnostic ? (
                                                                                    <div className='text-center mt-1'>
                                                                                        <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                                                                                    </div>
                                                                                ) : (
                                                                                    <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200 mt-1'
                                                                                        onClick={() => {
                                                                                            setIsModalDiagnosticOpen(true)
                                                                                        }}
                                                                                    >
                                                                                        <span className='mr-4'><i className="pi pi-verified"></i></span>
                                                                                        <span className='text-sm text-gray-700 font-medium'>Confirmer diagnostic</span>
                                                                                    </button>
                                                                                )}
                                                                            </>
                                                                        ) : (
                                                                            <></>
                                                                        )}
                                                                    </div>
                                                                </>
                                                            )}
                                                        </>
                                                    ) : (
                                                        <></>
                                                    )}
                                                    {isComplet ? (
                                                        <>
                                                            {loadingDiagnostic || loadingVerification ? (
                                                                <div className='text-center'>
                                                                    <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                                                                </div>
                                                            ) : (
                                                                <div className="space-y-0.5">
                                                                    {isCloture ? (
                                                                        <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200 mt-1'
                                                                            onClick={() => {
                                                                                setIsModalClotureOpen(true)
                                                                            }}
                                                                        >
                                                                            <span className='mr-4'><i className="pi pi-circle-fill"></i></span>
                                                                            <span className='text-sm text-gray-700 font-medium'>Cloturer décomm</span>
                                                                        </button>
                                                                    ) : (
                                                                        <></>
                                                                    )}
                                                                    {isDiagnostiqueur ? (
                                                                        <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200 mt-1'
                                                                            onClick={() => {
                                                                                setErrorCancelDiagnostic('')
                                                                                setIsModalCancelDiagnosticOpen(true)
                                                                            }}
                                                                        >
                                                                            <span className='mr-4'><i className="pi pi-replay"></i></span>
                                                                            <span className='text-sm text-gray-700 font-medium'>Annuler diagnostic</span>
                                                                        </button>
                                                                    ) : (
                                                                        <></>
                                                                    )}
                                                                </div>
                                                            )}
                                                        </>
                                                    ) : (
                                                        <></>
                                                    )}
                                                    {isReouvreur ? (
                                                        <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200 mt-1'
                                                            onClick={ouvrirReouverture}
                                                        >
                                                            <span className='mr-4'><i className="pi pi-lock-open"></i></span>
                                                            <span className='text-sm text-gray-700 font-medium'>Rouvrir le décom</span>
                                                        </button>
                                                    ) : (
                                                        <></>
                                                    )}
                                                    {isReparateur && nbAReparerRestants > 0 ? (
                                                        <button
                                                            onClick={() => {
                                                                navigate(`/reparation-tpe`, {
                                                                    state: {
                                                                        from: 'decom-details',
                                                                        idDecom
                                                                    }
                                                                })
                                                            }}
                                                            className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200 mt-1'>
                                                            <span className='mr-4'><i className="pi pi-wrench"></i></span>
                                                            <span className='text-sm text-gray-700 font-medium'>Réparer TPE ({nbAReparerRestants})</span>
                                                        </button>
                                                    ) : (
                                                        <></>
                                                    )}
                                                    {isLivreurParam && nbParamRestants > 0 ? (
                                                        <Link to={`/livraison-param-decom?decom=${idDecom}`} className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200 mt-1'>
                                                            <span className='mr-4'><i className="pi pi-cog"></i></span>
                                                            <span className='text-sm text-gray-700 font-medium'>Livrer TPE à paramétrer ({nbParamRestants})</span>
                                                        </Link>
                                                    ) : (
                                                        <></>
                                                    )}
                                                    {livraisonParam ? (
                                                        <>
                                                            <button
                                                                onClick={() => {
                                                                    navigate(`/creer-stock`, {
                                                                        state: {
                                                                            from: 'demande-details',
                                                                            idDemande: id
                                                                        }
                                                                    })
                                                                }}
                                                                className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200' >
                                                                <span className='mr-4'><i className="pi pi-shopping-cart"></i></span>
                                                                <span className='text-sm text-gray-700 font-medium'>Livraison Param</span>
                                                            </button>
                                                        </>
                                                    ) : (
                                                        <></>
                                                    )}
                                                    {livraisonRepare ? (
                                                        <>
                                                            <button
                                                                onClick={() => {
                                                                    navigate(`/reparation-tpe`, {
                                                                        state: {
                                                                            from: 'decom-details',
                                                                            idDecom
                                                                        }
                                                                    })
                                                                }}
                                                                className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200' >
                                                                <span className='mr-4'><i className="pi pi-wrench"></i></span>
                                                                <span className='text-sm text-gray-700 font-medium'>Réparation TPE</span>
                                                            </button>
                                                        </>
                                                    ) : (
                                                        <></>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                        {/* Première partie de page avec les commentaires et les fichiers uploads */}
                                        <div>
                                            <div className="space-y-3">
                                                {commentaireDecom ? (
                                                    <>
                                                        <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                            <div className='mb-6 pb-2 w-full border-b text-left'>
                                                                <span className='text-sm mr-2'>Commentaire livreur</span>
                                                                <span className='text-sm'><i className="pi pi-comment"></i></span>
                                                            </div>
                                                            <p className='text-sm text-blue-500 text-left'>{commentaireDecom}</p>
                                                        </div>
                                                    </>
                                                ) : (
                                                    <></>
                                                )}
                                                {/* Les fichiers que le décommissionneur a upload lors du remplissage de formulaire de décom */}
                                                <div>
                                                    {decomFiles.length > 0 ? (
                                                        <>
                                                            <div>
                                                                <span className="text-xs text-gray-500">Pièce(s) jointe(s) décommissionneur</span>
                                                            </div>
                                                            <div className='grid grid-cols-6 text-xs gap-1'>
                                                                {decomFiles.map((file) => {
                                                                    let icon = 'pi pi-file'
                                                                    let fileClass = 'flex items-center justify-between bg-gray-300 rounded p-0.5'
                                                                    if (file.path.endsWith('.pdf')) {
                                                                        icon = 'pi pi-file-pdf'
                                                                        fileClass = 'flex items-center justify-between bg-red-100 text-red-500 rounded p-0.5'
                                                                    } else if (file.path.endsWith('.docx')) {
                                                                        icon = 'pi pi-file-word'
                                                                        fileClass = 'flex items-center justify-between bg-blue-100 text-blue-600 rounded p-0.5'
                                                                    } else if (file.path.endsWith('.xlsx')) {
                                                                        icon = 'pi pi-file-excel'
                                                                        fileClass = 'flex items-center justify-between bg-green-100 text-green-600 rounded p-0.5'
                                                                    }
                                                                    return (
                                                                        <>
                                                                            {fileId == file.id ? (
                                                                                <>
                                                                                    <div className='text-center'>
                                                                                        <span className='mx-1'>
                                                                                            <ProgressSpinner style={{ width: '15px', height: '15px' }} strokeWidth="8" animationDuration=".5s" />
                                                                                        </span>
                                                                                    </div>
                                                                                </>
                                                                            ) : (
                                                                                <button key={file.id} className={fileClass} style={{ fontSize: '8px' }} onClick={() => handleSingleFile(file.id)}>
                                                                                    <i className={icon}></i>
                                                                                    <span className=''>{file.filename}</span>
                                                                                </button>
                                                                            )}
                                                                        </>
                                                                    )
                                                                })}
                                                            </div>
                                                        </>
                                                    ) : (
                                                        <></>
                                                    )}
                                                </div>
                                                {/* La suite des commentaires (commentaire de réception) */}
                                                {commentaireReception ? (
                                                    <>
                                                        <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                            <div className='mb-6 pb-2 w-full border-b text-left'>
                                                                <span className='text-sm mr-2'>Commentaire réception</span>
                                                                <span className='text-sm'><i className="pi pi-comment"></i></span>
                                                            </div>
                                                            <p className='text-sm text-blue-500 text-left'>{commentaireReception}</p>
                                                        </div>
                                                    </>
                                                ) : (
                                                    <></>
                                                )}
                                                {commentaireTransmission ? (
                                                    <>
                                                        <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                            <div className='mb-6 pb-2 w-full border-b text-left'>
                                                                <span className='text-sm mr-2'>Commentaire transmission maintenance</span>
                                                                <span className='text-sm'><i className="pi pi-comment"></i></span>
                                                            </div>
                                                            <p className='text-sm text-blue-500 text-left'>{commentaireTransmission}</p>
                                                        </div>
                                                    </>
                                                ) : (
                                                    <></>
                                                )}
                                                {commentaireValidationMaintenance ? (
                                                    <>
                                                        <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                            <div className='mb-6 pb-2 w-full border-b text-left'>
                                                                <span className='text-sm mr-2'>Commentaire validation maintenance</span>
                                                                <span className='text-sm'><i className="pi pi-comment"></i></span>
                                                            </div>
                                                            <p className='text-sm text-blue-500 text-left'>{commentaireValidationMaintenance}</p>
                                                        </div>
                                                    </>
                                                ) : (
                                                    <></>
                                                )}
                                                {historiqueClotures.some((item) => item.type === 'reouverture') ? (
                                                    <>
                                                        <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                            <div className='mb-4 pb-2 w-full border-b text-left'>
                                                                <span className='text-sm mr-2'>Clôtures et réouvertures</span>
                                                                <span className='text-sm'><i className="pi pi-history"></i></span>
                                                            </div>
                                                            <div className='space-y-3 text-left'>
                                                                {(() => {
                                                                    let numero = 0
                                                                    return historiqueClotures.map((item) => {
                                                                        if (item.type === 'cloture') numero += 1
                                                                        const tpes = item.type === 'reouverture' ? JSON.parse(item.liste_sn || '[]') : []
                                                                        return (
                                                                            <div key={item.id} className='text-xs'>
                                                                                <div>
                                                                                    <span className={item.type === 'cloture' ? 'font-semibold text-gray-700' : 'font-semibold text-orange-500'}>
                                                                                        {item.type === 'cloture' ? `Clôture n°${numero}` : 'Réouverture'}
                                                                                    </span>
                                                                                    <span className='text-gray-500'> · {item.forms?.created_at ? formatDate(item.forms.created_at) : ''} · {item.forms?.nom_user}</span>
                                                                                </div>
                                                                                {item.forms?.commentaire ? (
                                                                                    <p className='text-blue-500'>{item.type === 'reouverture' ? 'Motif : ' : ''}{item.forms.commentaire}</p>
                                                                                ) : (
                                                                                    <></>
                                                                                )}
                                                                                {tpes.length > 0 ? (
                                                                                    <p className='text-gray-500'>TPE rouverts : {tpes.map((t) => t.sn).join(', ')}</p>
                                                                                ) : (
                                                                                    <></>
                                                                                )}
                                                                            </div>
                                                                        )
                                                                    })
                                                                })()}
                                                            </div>
                                                        </div>
                                                    </>
                                                ) : (
                                                    <></>
                                                )}
                                                {commentaireDiagnostic ? (
                                                    <>
                                                        <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                            <div className='mb-6 pb-2 w-full border-b text-left'>
                                                                <span className='text-sm mr-2'>{titreDiagnostic}</span>
                                                                <span className='text-sm'><i className="pi pi-comment"></i></span>
                                                            </div>
                                                            <p className='text-sm text-blue-500 text-left'>{commentaireDiagnostic}</p>
                                                        </div>
                                                    </>
                                                ) : (
                                                    <></>
                                                )}
                                                {commentaireVerification ? (
                                                    <>
                                                        <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                            <div className='mb-6 pb-2 w-full border-b text-left'>
                                                                <span className='text-sm mr-2'>Commentaire vérification</span>
                                                                <span className='text-sm'><i className="pi pi-comment"></i></span>
                                                            </div>
                                                            <p className='text-sm text-blue-500 text-left'>{commentaireVerification}</p>
                                                        </div>
                                                    </>
                                                ) : (
                                                    <></>
                                                )}
                                            </div>
                                        </div>
                                        {/* Livraisons des TPE à paramétrer issues de ce décom */}
                                        {livraisonsParam.length > 0 ? (
                                            <div className='overflow-hidden p-4 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03] space-y-2'>
                                                <div className='pb-2 w-full border-b text-left'>
                                                    <span className='text-sm mr-2'>Livraisons TPE à paramétrer</span>
                                                    <span className='text-sm'><i className="pi pi-cog"></i></span>
                                                </div>
                                                <div className='flex flex-wrap gap-2 text-xs'>
                                                    {livraisonsParam.map((l) => (
                                                        <Link key={l.id} to={`/livraison-param-decom-details/${l.id}`} className='border rounded-lg px-2 py-1 hover:bg-gray-100'>
                                                            <span className='font-semibold'>#{l.id}</span>
                                                            <span className='mx-1'>·</span>
                                                            <span>{l.quantite} TPE</span>
                                                            <span className='mx-1'>·</span>
                                                            <span className='italic'>{l.statut}</span>
                                                        </Link>
                                                    ))}
                                                </div>
                                            </div>
                                        ) : (
                                            <></>
                                        )}
                                        {/* Lots de réparation issus de ce décom */}
                                        {lotsReparation.length > 0 ? (
                                            <div className='overflow-hidden p-4 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03] space-y-2'>
                                                <div className='pb-2 w-full border-b text-left'>
                                                    <span className='text-sm mr-2'>Lots de réparation</span>
                                                    <span className='text-sm'><i className="pi pi-wrench"></i></span>
                                                </div>
                                                <div className='flex flex-wrap gap-2 text-xs'>
                                                    {lotsReparation.map((l) => (
                                                        <Link key={l.id} to={`/reparation-tpe-details/${l.id}`} className='border rounded-lg px-2 py-1 hover:bg-gray-100'>
                                                            <span className='font-semibold'>#{l.id}</span>
                                                            <span className='mx-1'>·</span>
                                                            <span>{l.quantite} TPE</span>
                                                            <span className='mx-1'>·</span>
                                                            <span className='italic'>{l.statut}</span>
                                                        </Link>
                                                    ))}
                                                </div>
                                            </div>
                                        ) : (
                                            <></>
                                        )}
                                        {/* Deuxième partie de page avec le tableau de la liste de décommissionnement */}
                                        <div>
                                            <div>
                                                <div className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]">
                                                    <div className="flex justify-between p-4 pb-0">
                                                        <div className='p-4 pb-0 text-xs text-gray-600 space-x-3'>
                                                            <span>Total : {quantiteDecom}</span>
                                                            {isValideDecom ? (<><span>Total validé : {quantiteValideDecom}</span></>) : (<></>)}
                                                            {checking ? (
                                                                <>
                                                                    <span className=" font-medium">a réparer : <span className="text-blue-600">{totals.a_reparer}</span></span>
                                                                    <span className=" font-medium">paramétrage : <span className="text-blue-300">{totals.param}</span></span>
                                                                    <span className=" font-medium">rebut : <span className="text-red-500">{totals.rebut}</span></span>
                                                                </>
                                                            ) : (
                                                                <></>
                                                            )}
                                                        </div>
                                                        <div>
                                                            {loadingExtract ?
                                                                (
                                                                    <>
                                                                        <span className='flex items-center justify-center'>
                                                                            <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                                                                        </span>
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <button className="flex items-center text-red-600 justify-center rounded-full h-4 w-4 p-4 hover:text-white hover:bg-gray-dark hover:border-black transition-colors"
                                                                            onClick={handleExtractXLSX}>
                                                                            <span className="">
                                                                                <i className="pi pi-download"></i>
                                                                            </span>
                                                                        </button>
                                                                    </>
                                                                )
                                                            }
                                                        </div>
                                                    </div>
                                                    <div className="max-w-full overflow-x-auto">
                                                        {checking ? (
                                                            <>
                                                                <Table>
                                                                    {/* Table Header */}
                                                                    <TableHeader className="border-b border-gray-100 dark:border-white/[0.05]">
                                                                        <TableRow>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                N°
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Point Marchand
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                S/N
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Statut
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Retour technique
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Pièces Défectueuses
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Pièces Fonctionnelles
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Dernière modification
                                                                            </TableCell>
                                                                        </TableRow>
                                                                    </TableHeader>
                                                                    {/* Table Body */}
                                                                    <TableBody className="divide-y divide-gray-100 dark:divide-white/[0.05]">
                                                                        {listeDecom.map((item, index) => {
                                                                            let statutClass = ''
                                                                            let statut = item.statut
                                                                            if (item.statut == 'checking') {
                                                                                statutClass = 'text-warning-200 font-semi-bold'
                                                                            } else if (item.statut == 'parametrage') {
                                                                                statutClass = 'text-blue-200 font-semi-bold'
                                                                            } else if (item.statut == 'rebus') {
                                                                                statut = 'rebut'
                                                                                statutClass = 'text-red-500 font-semi-bold'
                                                                            } else if (item.statut == 'a_reparer') {
                                                                                statutClass = 'text-blue-600 font-semi-bold'
                                                                            }

                                                                            const piecesDefectueuses = item.pieces_defectueuses ? JSON.parse(item.pieces_defectueuses) : []
                                                                            const piecesRecuperables = item.pieces_recuperees ? JSON.parse(item.pieces_recuperees) : []
                                                                            return (
                                                                                <>
                                                                                    <TableRow>
                                                                                        <TableCell
                                                                                            className="px-4 py-3 text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                            {index + 1}
                                                                                        </TableCell>
                                                                                        <TableCell
                                                                                            className="px-4 py-3 text-gray-500 text-start text-xs dark:text-gray-400">
                                                                                            {item.point_marchand}
                                                                                        </TableCell>
                                                                                        <TableCell
                                                                                            className="px-4 py-3 text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                            {item.serial_number}
                                                                                        </TableCell>
                                                                                        <TableCell
                                                                                            className="px-4 py-3 text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                            <span className={statutClass}>
                                                                                                {statut}
                                                                                            </span>
                                                                                            {item.a_corriger ? (
                                                                                                <span className='ml-1 text-[10px] font-semibold rounded px-1 bg-orange-100 text-orange-500'>à corriger</span>
                                                                                            ) : (
                                                                                                <></>
                                                                                            )}
                                                                                        </TableCell>
                                                                                        <TableCell
                                                                                            className="px-4 py-3 text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                            {item.commentaire_retour}
                                                                                        </TableCell>
                                                                                        <TableCell
                                                                                            className="px-4 py-3 text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                            <div className="grid grid-cols-2 text-xs">
                                                                                                {piecesDefectueuses?.map((item) => {
                                                                                                    const piece = pieces.find((p) => {
                                                                                                        return p.id_piece == parseInt(item)
                                                                                                    })
                                                                                                    if (piece) {
                                                                                                        return (
                                                                                                            <>
                                                                                                                <div>
                                                                                                                    <span className="text-red-700 font-medium">{piece.nom_piece}</span>
                                                                                                                </div>
                                                                                                            </>
                                                                                                        )
                                                                                                    }
                                                                                                })}
                                                                                            </div>
                                                                                        </TableCell>
                                                                                        <TableCell
                                                                                            className="px-4 py-3 text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                            <div className="grid grid-cols-2 text-xs">
                                                                                                {piecesRecuperables?.map((item) => {
                                                                                                    const piece = pieces.find((p) => {
                                                                                                        return p.id_piece == parseInt(item)
                                                                                                    })
                                                                                                    if (piece) {
                                                                                                        return (
                                                                                                            <>
                                                                                                                <div>
                                                                                                                    <span className="text-green-700 font-medium">{piece.nom_piece}</span>
                                                                                                                </div>
                                                                                                            </>
                                                                                                        )
                                                                                                    }
                                                                                                })}
                                                                                            </div>
                                                                                        </TableCell>
                                                                                        <TableCell
                                                                                            className="px-4 py-3 text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                            {item.verifie_le ? (
                                                                                                <button className="text-left text-xs hover:text-blue-700" title="Voir l'historique de vérification"
                                                                                                    onClick={() => ouvrirHistorique(item.serial_number)}
                                                                                                >
                                                                                                    <div className="font-medium text-gray-700">{item.user_verification?.fullname || '—'}</div>
                                                                                                    <div>{formatDateHeure(item.verifie_le)} <i className="pi pi-history text-[10px]"></i></div>
                                                                                                </button>
                                                                                            ) : (
                                                                                                <span className="text-gray-300">—</span>
                                                                                            )}
                                                                                        </TableCell>
                                                                                    </TableRow>
                                                                                </>
                                                                            )
                                                                        })}
                                                                    </TableBody>
                                                                </Table>
                                                            </>
                                                        ) : (
                                                            <>
                                                                <Table>
                                                                    {/* Table Header */}
                                                                    <TableHeader className="border-b border-gray-100 dark:border-white/[0.05]">
                                                                        <TableRow>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                N°
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Point Marchand
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                S/N
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Modèle
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Banque
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Chargeur
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Carte SIM
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Carton
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Etat
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                RI
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Commercial
                                                                            </TableCell>
                                                                            <TableCell
                                                                                isHeader
                                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                                Commentaire
                                                                            </TableCell>
                                                                        </TableRow>
                                                                    </TableHeader>
                                                                    {/* Table Body */}
                                                                    <TableBody className="divide-y divide-gray-100 dark:divide-white/[0.05]">
                                                                        {listeDecom.map((item, index) => {
                                                                            const classList = "px-4 py-3 text-gray-500 text-start text-theme-xs dark:text-gray-400"
                                                                            // Une fois le décom validé, les TPE non retenus dans la liste validée sont grisés et barrés
                                                                            const isSelected = snValides.has(item.terminalSN)
                                                                            const classNonValide = "px-4 py-3 text-gray-500 text-start text-theme-xs opacity-20 line-through"
                                                                            const cellClass = isValideDecom ? (isSelected ? classList : classNonValide) : classList
                                                                            return (
                                                                                <TableRow key={item.terminalSN || index}>
                                                                                    <TableCell
                                                                                        className={cellClass}>
                                                                                        {index + 1}
                                                                                    </TableCell>
                                                                                    <TableCell
                                                                                        className={cellClass}>
                                                                                        {item.pointMarchand}
                                                                                    </TableCell>
                                                                                    <TableCell
                                                                                        className={cellClass}>
                                                                                        {item.terminalSN}
                                                                                    </TableCell>
                                                                                    <TableCell
                                                                                        className={cellClass}>
                                                                                        {item.nomModele || <span>N/A</span>}
                                                                                    </TableCell>
                                                                                    <TableCell
                                                                                        className={cellClass}>
                                                                                        {item.banque}
                                                                                    </TableCell>
                                                                                    <TableCell
                                                                                        className={cellClass}>
                                                                                        {item.hasChargeur ? (
                                                                                            <>
                                                                                                <span className="text-green-500">Oui</span>
                                                                                            </>
                                                                                        ) : (
                                                                                            <span className="text-red-500">Non</span>
                                                                                        )}
                                                                                    </TableCell>
                                                                                    <TableCell
                                                                                        className={cellClass}>
                                                                                        {item.hasCarteSim ? (
                                                                                            <>
                                                                                                <span className="text-green-500">Oui</span>
                                                                                            </>
                                                                                        ) : (
                                                                                            <span className="text-red-500">Non</span>
                                                                                        )}
                                                                                    </TableCell>
                                                                                    <TableCell
                                                                                        className={cellClass}>
                                                                                        {item.hasCarton ? (
                                                                                            <>
                                                                                                <span className="text-green-500">Oui</span>
                                                                                            </>
                                                                                        ) : (
                                                                                            <span className="text-red-500">Non</span>
                                                                                        )}
                                                                                    </TableCell>
                                                                                    <TableCell
                                                                                        className={cellClass}>
                                                                                        <span style={{ fontSize: '9px' }}>
                                                                                            {item.etat}
                                                                                        </span>
                                                                                    </TableCell>
                                                                                    <TableCell
                                                                                        className={cellClass}>
                                                                                        {item.RI}
                                                                                    </TableCell>
                                                                                    <TableCell
                                                                                        className={cellClass}>
                                                                                        {item.nomCommercial}
                                                                                    </TableCell>
                                                                                    <TableCell
                                                                                        className={cellClass}>
                                                                                        <span style={{ fontSize: '9px' }}>
                                                                                            {item.commentaire}
                                                                                        </span>
                                                                                    </TableCell>
                                                                                </TableRow>
                                                                            )
                                                                        })}
                                                                    </TableBody>
                                                                </Table>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </>
                        )}
                    </>
                )}
            </div>

            <Modal isOpen={isModalCancelOpen} onClose={() => setIsModalCancelOpen(false)} className="p-4 max-w-md">
                <div className="space-y-7">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-black text-white font-medium">Annuler</span>
                    </div>
                    <div className="text-center text-sm font-medium">
                        <span>Êtes-vous sûr de vouloir annuler ce décommissionnement ?</span>
                    </div>
                    <div>
                        <div className="flex justify-between">
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                    onClick={() => setIsModalCancelOpen(false)}
                                >
                                    Non
                                </button>
                            </div>
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                    onClick={handleCancelDecom}
                                >
                                    Oui
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalReceptionOpen} onClose={() => setIsModalReceptionOpen(false)} className="p-4 max-w-md">
                <div className="space-y-7">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-blue-200 text-blue-500 font-medium">Confirmer</span>
                    </div>
                    <div className="text-center text-sm font-medium">
                        <span>Confirmer la réception de {quantiteDecom} TPE(s) à décommissionner</span>
                    </div>
                    {isReg ? (
                        <>
                            <div className='w-full'>
                                <Label>Date Réception <span className="text-red-700">*</span></Label>
                                <Calendar
                                    value={selectedDateReception}
                                    locale="fr"
                                    onChange={(e) => setSelectedDateReception(e.value)}
                                    dateFormat="dd/mm/yy"
                                    placeholder="dd/mm/yyyy"
                                    minDate={new Date(dateRegul)}
                                    maxDate={new Date()}
                                    className="w-full"
                                    style={{ fontSize: '2px' }}
                                />
                            </div>
                        </>
                    ) : (
                        <></>
                    )}
                    <div>
                        <Label>Commentaire</Label>
                        <TextArea
                            value={messageReception}
                            onChange={(value) => setMessageReception(value)}
                            rows={3}
                            placeholder="Ajoutez un commentaire"
                        />
                    </div>
                    <div className="text-center">
                        <span className="text-red-700 text-xs">{errorReception}</span>
                    </div>
                    <div>
                        <div className="w-full flex justify-center items-center">
                            <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                onClick={handleReceptionDecom}
                            >
                                Valider
                            </button>
                        </div>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalReturnOpen} onClose={() => setIsModalReturnOpen(false)} className="p-4 max-w-md">
                <div className="space-y-5">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-red-200 text-red-500 font-medium">Retourner</span>
                    </div>
                    <div className="text-center text-sm font-medium">
                        <span>Donnez la raison du retour</span>
                    </div>
                    <div>
                        <Label>Commentaire <span className="text-red-700">*</span></Label>
                        <TextArea
                            value={messageReturn}
                            onChange={(value) => setMessageReturn(value)}
                            rows={3}
                            placeholder="Ajoutez un commentaire"
                        />
                    </div>
                    <div>
                        <div className="w-full flex justify-center items-center">
                            <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                onClick={handleReturn}
                            >
                                Retourner
                            </button>
                        </div>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalTransmissionOpen} onClose={() => setIsModalTransmissionOpen(false)} className="p-4 max-w-md">
                <div className="space-y-7">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-orange-100 text-orange-500 font-medium">Transmettre</span>
                    </div>
                    <div className="text-center text-sm font-medium">
                        <span>Transmettre {quantiteValideDecom} TPE(s) validé(s) à la maintenance ?</span>
                    </div>
                    {isReg ? (
                        <>
                            <div className='w-full'>
                                <Label>Date Transmission <span className="text-red-700">*</span></Label>
                                <Calendar
                                    value={selectedDateTransmission}
                                    locale="fr"
                                    onChange={(e) => setSelectedDateTransmission(e.value)}
                                    dateFormat="dd/mm/yy"
                                    placeholder="dd/mm/yyyy"
                                    minDate={dateValidation ? new Date(dateValidation) : new Date(dateRegul)}
                                    maxDate={new Date()}
                                    className="w-full"
                                    style={{ fontSize: '2px' }}
                                />
                            </div>
                        </>
                    ) : (
                        <></>
                    )}
                    <div>
                        <Label>Commentaire</Label>
                        <TextArea
                            value={messageTransmission}
                            onChange={(value) => setMessageTransmission(value)}
                            rows={3}
                            placeholder="Ajoutez un commentaire"
                        />
                    </div>
                    <div className="text-center">
                        <span className="text-red-700 text-xs">{errorTransmission}</span>
                    </div>
                    <div>
                        <div className="flex justify-between">
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                    onClick={() => setIsModalTransmissionOpen(false)}
                                >
                                    Non
                                </button>
                            </div>
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                    onClick={handleTransmissionMaintenance}
                                >
                                    Oui
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalClotureOpen} onClose={() => setIsModalClotureOpen(false)} className="p-4 max-w-md">
                <div className="space-y-7">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-black text-white font-medium">Clôture</span>
                    </div>
                    <div className="text-center text-sm font-medium">
                        <span>Êtes-vous sûr de vouloir clôturer ce décommissionnement ?</span>
                        {nbClotures > 0 ? (
                            <p className="mt-2 text-xs text-orange-500">
                                Nouvelle clôture (n°{nbClotures + 1}) : seuls les TPE rouverts ({listeDecom.filter((item) => item.a_corriger).length}) seront retraités dans le parc.
                            </p>
                        ) : (
                            <></>
                        )}
                    </div>
                    <div>
                        <Label>Commentaire</Label>
                        <TextArea
                            value={messageCloture}
                            onChange={(value) => setMessageCloture(value)}
                            rows={3}
                            placeholder="Ajoutez un commentaire"
                        />
                    </div>
                    <div>
                        <div className="flex justify-between">
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                    onClick={() => setIsModalClotureOpen(false)}
                                >
                                    Non
                                </button>
                            </div>
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                    onClick={handleClotureDecom}
                                >
                                    Oui
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalDiagnosticOpen} onClose={() => setIsModalDiagnosticOpen(false)} className="p-4 max-w-md">
                <div className="space-y-7">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-green-100 text-green-700 font-medium">Confirmer diagnostic</span>
                    </div>
                    <div className="text-center text-sm font-medium">
                        <span>La vérification technique des {listeDecom.length} TPE(s) est terminée. Une fois le diagnostic confirmé, plus aucune vérification ne sera possible et le décom pourra être clôturé.</span>
                    </div>
                    <div className="text-center text-xs space-x-3">
                        <span>a réparer : <span className="text-blue-600 font-medium">{totals.a_reparer}</span></span>
                        <span>paramétrage : <span className="text-blue-300 font-medium">{totals.param}</span></span>
                        <span>rebut : <span className="text-red-500 font-medium">{totals.rebut}</span></span>
                    </div>
                    <div>
                        <Label>Commentaire</Label>
                        <TextArea
                            value={messageDiagnostic}
                            onChange={(value) => setMessageDiagnostic(value)}
                            rows={3}
                            placeholder="Ajoutez un commentaire"
                        />
                    </div>
                    <div>
                        <div className="flex justify-between">
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                    onClick={() => setIsModalDiagnosticOpen(false)}
                                >
                                    Non
                                </button>
                            </div>
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                    onClick={handleConfirmDiagnostic}
                                >
                                    Oui
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalCancelDiagnosticOpen} onClose={() => setIsModalCancelDiagnosticOpen(false)} className="p-4 max-w-md">
                <div className="space-y-7">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-red-200 text-red-500 font-medium">Annuler diagnostic</span>
                    </div>
                    <div className="text-center text-sm font-medium">
                        <span>Le décom repassera en vérification pour permettre une nouvelle vérification technique. La clôture ne sera plus possible tant que le diagnostic n'aura pas été reconfirmé.</span>
                    </div>
                    <div>
                        <Label>Motif <span className="text-red-700">*</span></Label>
                        <TextArea
                            value={messageCancelDiagnostic}
                            onChange={(value) => setMessageCancelDiagnostic(value)}
                            rows={3}
                            placeholder="Pourquoi une nouvelle vérification est-elle nécessaire ?"
                        />
                    </div>
                    <div className="text-center">
                        <span className="text-red-700 text-xs">{errorCancelDiagnostic}</span>
                    </div>
                    <div>
                        <div className="flex justify-between">
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                    onClick={() => setIsModalCancelDiagnosticOpen(false)}
                                >
                                    Non
                                </button>
                            </div>
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                    onClick={handleCancelDiagnostic}
                                >
                                    Oui
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalHistoriqueOpen} onClose={() => setIsModalHistoriqueOpen(false)} className="p-4 max-w-3xl">
                <div className="space-y-5">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-blue-100 text-blue-600 font-medium">Historique de vérification · {snHistorique}</span>
                    </div>
                    {loadingHistorique ? (
                        <div className='text-center'>
                            <ProgressSpinner style={{ width: '30px', height: '30px' }} strokeWidth="8" animationDuration=".5s" />
                        </div>
                    ) : (
                        <div className="max-h-96 overflow-y-auto space-y-3">
                            {(historiqueVerification || []).filter((h) => h.serial_number == snHistorique).length === 0 ? (
                                <p className="text-center text-xs text-gray-400">Aucune modification enregistrée pour ce TPE.</p>
                            ) : (
                                (historiqueVerification || []).filter((h) => h.serial_number == snHistorique).map((h) => (
                                    <div key={h.id} className="border rounded-lg p-3 text-xs space-y-1">
                                        <div className="flex justify-between">
                                            <span className="font-semibold text-gray-700">{h.utilisateur || '—'}</span>
                                            <span className="text-gray-500">{formatDateHeure(h.date)}</span>
                                        </div>
                                        <div>
                                            Statut : <span className="text-gray-500">{libelleStatut(h.ancien_statut)}</span> → <span className="font-semibold">{libelleStatut(h.statut)}</span>
                                        </div>
                                        {h.ancien_pieces_defectueuses !== h.pieces_defectueuses ? (
                                            <div>Pièces défectueuses : <span className="text-gray-500">{nomsPieces(h.ancien_pieces_defectueuses)}</span> → <span className="text-red-700">{nomsPieces(h.pieces_defectueuses)}</span></div>
                                        ) : (
                                            <></>
                                        )}
                                        {h.ancien_pieces_recuperees !== h.pieces_recuperees ? (
                                            <div>Pièces fonctionnelles : <span className="text-gray-500">{nomsPieces(h.ancien_pieces_recuperees)}</span> → <span className="text-green-700">{nomsPieces(h.pieces_recuperees)}</span></div>
                                        ) : (
                                            <></>
                                        )}
                                        {(h.commentaire_retour || '') !== (h.ancien_commentaire_retour || '') ? (
                                            <div>Retour technique : <span className="text-blue-500">{h.commentaire_retour || '—'}</span></div>
                                        ) : (
                                            <></>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>
                    )}
                    <div className="w-full flex justify-center">
                        <button className="w-1/3 flex items-center justify-center bg-gray-200 p-2 rounded-2xl"
                            onClick={() => setIsModalHistoriqueOpen(false)}
                        >
                            Fermer
                        </button>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalReouvertureOpen} onClose={() => setIsModalReouvertureOpen(false)} className="p-4 max-w-4xl">
                <div className="space-y-5">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-orange-100 text-orange-500 font-medium">Rouvrir le décom</span>
                    </div>
                    <div className="text-center text-sm font-medium">
                        <span>Choisissez les TPE dont la vérification doit être corrigée. Le décom repassera en vérification technique, puis devra être confirmé et clôturé de nouveau. Seuls les TPE sélectionnés seront retraités à la nouvelle clôture.</span>
                    </div>
                    {loadingCorrection ? (
                        <div className='text-center'>
                            <ProgressSpinner style={{ width: '30px', height: '30px' }} strokeWidth="8" animationDuration=".5s" />
                        </div>
                    ) : (
                        <div className="max-h-80 overflow-y-auto border rounded-lg">
                            <table className="w-full text-xs">
                                <thead className="bg-gray-50 sticky top-0">
                                    <tr className="text-left text-gray-500">
                                        <th className="p-2"></th>
                                        <th className="p-2">S/N</th>
                                        <th className="p-2">Point marchand</th>
                                        <th className="p-2">Diagnostic</th>
                                        <th className="p-2">Statut parc</th>
                                        <th className="p-2">Détail</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y">
                                    {tpesCorrection.map((tpe) => (
                                        <tr key={tpe.id} className={tpe.verrouille ? 'text-gray-400 bg-gray-50' : 'text-gray-700'}>
                                            <td className="p-2">
                                                <input
                                                    type="checkbox"
                                                    disabled={tpe.verrouille}
                                                    checked={snACorriger.includes(tpe.serial_number)}
                                                    onChange={() => toggleSnACorriger(tpe.serial_number)}
                                                />
                                            </td>
                                            <td className="p-2 font-medium">{tpe.serial_number}</td>
                                            <td className="p-2">{tpe.point_marchand}</td>
                                            <td className="p-2">{tpe.statut == 'rebus' ? 'rebut' : tpe.statut}</td>
                                            <td className="p-2">{tpe.statut_parc}</td>
                                            <td className="p-2">
                                                {tpe.verrouille ? (
                                                    <span className="text-red-500"><i className="pi pi-lock text-[10px] mr-1"></i>{tpe.motifs.join(' ; ')}</span>
                                                ) : (tpe.etapes || []).length > 0 ? (
                                                    <span className="text-orange-500">
                                                        Sera retiré de : {tpe.etapes.map((e) => `${LIBELLES_ETAPES[e.type]} n°${e.id}`).join(', ')}
                                                    </span>
                                                ) : (
                                                    <span className="text-green-600">Corrigeable</span>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                    {etapesImpactees.length > 0 ? (
                        <div className="text-xs text-orange-600 bg-orange-50 rounded p-2">
                            <p className="font-semibold">Etapes non clôturées modifiées :</p>
                            <p>{etapesImpactees.map((e) => `${LIBELLES_ETAPES[e.type]} n°${e.id} (${e.statut})`).join(', ')}</p>
                            <p>Les TPE sélectionnés en sont retirés. Une étape qui ne contient plus aucun TPE est annulée (y compris une demande de rebut) ; une livraison dont il ne reste aucun TPE reçu repasse en attente de réception.</p>
                        </div>
                    ) : (
                        <></>
                    )}
                    <div>
                        <Label>Motif <span className="text-red-700">*</span></Label>
                        <TextArea
                            value={motifReouverture}
                            onChange={(value) => setMotifReouverture(value)}
                            rows={3}
                            placeholder="Pourquoi la vérification doit-elle être corrigée ?"
                        />
                    </div>
                    <div className="text-center">
                        <span className="text-red-700 text-xs">{errorReouverture}</span>
                    </div>
                    <div>
                        {loadingReouverture ? (
                            <div className='text-center'>
                                <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                            </div>
                        ) : (
                            <div className="flex justify-between">
                                <div className="w-full flex justify-center items-center">
                                    <button className="w-1/2 flex items-center justify-center bg-gray-200 p-2 rounded-2xl"
                                        onClick={() => setIsModalReouvertureOpen(false)}
                                    >
                                        Annuler
                                    </button>
                                </div>
                                <div className="w-full flex justify-center items-center">
                                    <button className="w-1/2 flex items-center justify-center bg-orange-300 p-2 rounded-2xl disabled:opacity-50"
                                        disabled={snACorriger.length === 0}
                                        onClick={handleReouverture}
                                    >
                                        Rouvrir ({snACorriger.length})
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </Modal>
        </>
    )
}
