import {AppBar, Button, Toolbar, Typography} from "@mui/material";
import {LanguageButton} from "./LanguageButton.tsx";
import {useTranslation} from "../contexts/Translation.tsx";
import {headerName} from '../config.ts';
import {useAppState} from '../contexts/Application.tsx';


export const Header = () => {
    const {language, setLanguage} = useTranslation()
    const {userInfo} = useAppState();

    return (
        <AppBar position="static" color={"inherit"} elevation={1}>
            <Toolbar variant="dense">
                <Typography variant="h6" color="inherit" component="div" sx={{flexGrow: 1}}>
                    {headerName}
                </Typography>
                {userInfo?.isAdmin && <Button component="a" href="/_admin" sx={{mr: 1}}>管理</Button>}
                <LanguageButton language={language} setLanguage={setLanguage} />
            </Toolbar>
        </AppBar>
    )
}
